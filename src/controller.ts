import { mkdir, open, readFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { disposeAll, type DisposableLike } from './util/disposable';
import type { AdbClient, AdbDeviceState } from './adb/adbClient';
import { readConfig } from './config';
import { SessionNotRunningError, SetupError } from './errors';
import { errorMessage } from './util/logger';
import { findReportedError, type SessionStatus, type WaydroidClient } from './waydroid/waydroidClient';
import { ensureWaylandDisplay } from './waydroid/nestedCompositor';

const SESSION_START_TIMEOUT_MS = 90_000;
const ADB_BOOT_TIMEOUT_MS = 120_000;
const ADB_RECONNECT_INTERVAL_MS = 5_000;
const BACKGROUND_POLL_MS = 15_000;

export type Transition = 'starting' | 'stopping' | undefined;

export interface WaydroidState {
  session: SessionStatus;
  adb: AdbDeviceState;
  ipAddress?: string;
  transition: Transition;
}

/**
 * The single source of truth for Waydroid's state.
 *
 * Waydroid sends no change notifications, so the state is polled: often while the
 * window is focused and rarely otherwise. Views listen to `onDidChangeState`; commands
 * call `ensureDevice()` to get a ready adb serial.
 */
export class WaydroidController implements vscode.Disposable {
  private readonly changeEmitter = new vscode.EventEmitter<WaydroidState>();
  readonly onDidChangeState = this.changeEmitter.event;

  private state: WaydroidState = {
    session: { kind: 'unavailable', reason: 'Checking Waydroid…' },
    adb: 'disconnected',
    transition: undefined,
  };
  private pollTimer: NodeJS.Timeout | undefined;
  private refreshing: Promise<void> | undefined;
  private lastConnectAttempt = 0;
  private warnedUnauthorized = false;
  private disposed = false;
  private readonly disposables: DisposableLike[] = [];

  constructor(
    readonly waydroid: WaydroidClient,
    readonly adb: AdbClient,
    private readonly logger: vscode.LogOutputChannel,
    private readonly logDirectory: vscode.Uri,
  ) {
    this.disposables.push(
      this.changeEmitter,
      vscode.window.onDidChangeWindowState((windowState) => {
        if (windowState.focused) {
          void this.refresh();
        }
      }),
    );
  }

  get current(): WaydroidState {
    return this.state;
  }

  /** The adb serial of the container, known while a session is running. */
  get serial(): string | undefined {
    return this.state.ipAddress ? `${this.state.ipAddress}:${readConfig().adbPort}` : undefined;
  }

  get isRunning(): boolean {
    return this.state.session.kind === 'running' || this.state.session.kind === 'frozen';
  }

  /** Starts polling. */
  start(): void {
    this.publishContext();
    void this.refresh();
  }

  /** Re-reads the state now; concurrent callers share one refresh. */
  refresh(): Promise<void> {
    this.refreshing ??= this.doRefresh().finally(() => {
      this.refreshing = undefined;
      this.scheduleNextPoll();
    });
    return this.refreshing;
  }

  /** Starts a session if needed and waits until Android is reachable over adb. */
  async startSession(progress?: vscode.Progress<{ message?: string }>): Promise<void> {
    await this.refresh();
    const status = this.state.session;
    if (status.kind === 'unavailable') {
      throw new SetupError(status.reason, status.hint);
    }
    if (status.kind === 'frozen') {
      await this.waydroid.unfreeze();
    }
    if (status.kind === 'stopped') {
      this.setTransition('starting');
      try {
        progress?.report({ message: 'Starting the session…' });
        await this.spawnSessionAndWait();
      } finally {
        this.setTransition(undefined);
      }
    }
    await this.refresh();
    if (readConfig().autoConnectAdb) {
      progress?.report({ message: 'Waiting for Android to boot…' });
      await this.waitForAdb();
    }
  }

  async stopSession(): Promise<void> {
    this.setTransition('stopping');
    try {
      const serial = this.serial;
      if (serial) {
        // Drop the TCP connection first so adb does not keep a stale "offline" device.
        await this.adb.disconnect(serial).catch((error: unknown) => {
          this.logger.debug(`adb disconnect failed: ${errorMessage(error)}`);
        });
      }
      await this.waydroid.stopSession();
    } finally {
      this.setTransition(undefined);
      await this.refresh();
    }
  }

  /** Returns the serial of a running, unfrozen, adb-authorized container. */
  async ensureDevice(): Promise<string> {
    await this.refresh();
    if (!this.isRunning) {
      throw new SessionNotRunningError();
    }
    if (this.state.session.kind === 'frozen') {
      // adb calls hang against a frozen container.
      await this.waydroid.unfreeze();
      await this.refresh();
    }
    if (this.state.adb !== 'device') {
      await this.waitForAdb(15_000);
    }
    const serial = this.serial;
    if (!serial) {
      throw new SetupError('The container has no IP address yet.', 'Wait a moment and try again.');
    }
    return serial;
  }

  /** Connects adb, retrying until Android has booted or the timeout passes. */
  async waitForAdb(timeoutMs = ADB_BOOT_TIMEOUT_MS): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let lastError = 'the container did not answer';
    while (Date.now() < deadline) {
      const ip = this.state.ipAddress ?? (await this.waydroid.getIpAddress());
      if (ip) {
        const serial = `${ip}:${readConfig().adbPort}`;
        try {
          await this.adb.connect(serial);
          const adbState = await this.adb.getState(serial);
          if (adbState === 'unauthorized') {
            this.update({ ipAddress: ip, adb: adbState });
            this.warnUnauthorized();
            throw new SetupError(
              'adb is not authorized yet.',
              'Accept the "Allow USB debugging" prompt inside Waydroid, then try again.',
            );
          }
          if (adbState === 'device') {
            const booted = (await this.adb.shell(serial, ['getprop', 'sys.boot_completed'], 5_000)).trim();
            if (booted === '1') {
              this.update({ ipAddress: ip, adb: 'device' });
              return;
            }
            lastError = 'Android is still booting';
          }
        } catch (error) {
          if (error instanceof SetupError) {
            throw error;
          }
          lastError = errorMessage(error);
        }
      }
      await delay(2_000);
      await this.refresh();
      if (!this.isRunning) {
        throw new SessionNotRunningError('The Waydroid session stopped while waiting for adb.');
      }
    }
    throw new Error(`adb could not reach Waydroid: ${lastError}.`);
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.pollTimer);
    disposeAll(this.disposables);
  }

  private async doRefresh(): Promise<void> {
    try {
      const session = await this.waydroid.getStatus();
      const running = session.kind === 'running' || session.kind === 'frozen';
      let ipAddress = running ? (session.session.ipAddress ?? this.state.ipAddress) : undefined;
      if (running && !ipAddress) {
        ipAddress = await this.waydroid.getIpAddress();
      }

      let adb: AdbDeviceState = 'disconnected';
      // Skip adb while frozen: calls would block until the container wakes up.
      if (session.kind === 'running' && ipAddress) {
        adb = await this.syncAdb(`${ipAddress}:${readConfig().adbPort}`);
      } else if (session.kind === 'frozen') {
        adb = this.state.adb;
      }
      this.update({ session, ipAddress, adb });
    } catch (error) {
      this.logger.error(`Refreshing the Waydroid state failed: ${errorMessage(error)}`);
    }
  }

  /** Reads adb's state and reconnects in the background when that is enabled. */
  private async syncAdb(serial: string): Promise<AdbDeviceState> {
    let adbState = await this.adb.getState(serial);
    const shouldReconnect =
      adbState !== 'device' &&
      readConfig().autoConnectAdb &&
      this.state.transition === undefined &&
      Date.now() - this.lastConnectAttempt > ADB_RECONNECT_INTERVAL_MS;
    if (shouldReconnect) {
      this.lastConnectAttempt = Date.now();
      try {
        await this.adb.connect(serial);
        adbState = await this.adb.getState(serial);
      } catch (error) {
        this.logger.debug(`Automatic adb connect failed: ${errorMessage(error)}`);
      }
    }
    if (adbState === 'unauthorized') {
      this.warnUnauthorized();
    }
    return adbState;
  }

  private warnUnauthorized(): void {
    if (this.warnedUnauthorized) {
      return;
    }
    this.warnedUnauthorized = true;
    void vscode.window.showWarningMessage(
      'Waydroid is asking whether to allow USB debugging. Accept the prompt inside Waydroid to use adb.',
    );
  }

  /**
   * Spawns the session and waits until the container runs. Its output goes to a log
   * file rather than a pipe, so the session survives VS Code closing.
   */
  private async spawnSessionAndWait(): Promise<void> {
    const config = readConfig();
    await mkdir(this.logDirectory.fsPath, { recursive: true });
    // On X11 this starts weston nested in a window when no Wayland socket exists.
    const wayland = await ensureWaylandDisplay(
      {
        configuredDisplay: config.waylandDisplay,
        nestedCompositor: config.nestedCompositor,
        nestedSize: config.nestedSize,
        env: process.env,
        logPath: path.join(this.logDirectory.fsPath, 'weston.log'),
      },
      this.waydroid.runner,
      this.logger,
    );
    const logPath = path.join(this.logDirectory.fsPath, 'waydroid-session.log');
    const logFile = await open(logPath, 'w');
    let exitCode: number | null | undefined;
    try {
      const child = this.waydroid.spawnSession({
        stdio: ['ignore', logFile.fd, logFile.fd],
        env: { ...process.env, WAYLAND_DISPLAY: wayland.display },
      });
      child.on('exit', (code) => {
        exitCode = code;
      });
      child.on('error', (error) => {
        this.logger.error(`waydroid session start failed: ${error.message}`);
        exitCode = -1;
      });
    } finally {
      // The child holds its own copy of the descriptor.
      await logFile.close();
    }
    this.logger.info(`Started "waydroid session start" (output in ${logPath})`);

    const deadline = Date.now() + SESSION_START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await delay(1_000);
      const status = await this.waydroid.getStatus();
      if (status.kind === 'running') {
        this.update({ session: status });
        return;
      }
      if (exitCode !== undefined) {
        const output = await readFile(logPath, 'utf8').catch(() => '');
        this.logger.error(`waydroid session start exited (code ${exitCode}):\n${output}`);
        throw new Error(
          `The Waydroid session did not start: ${findReportedError(output) ?? lastLine(output) ?? `exit code ${exitCode}`}`,
        );
      }
    }
    throw new Error(
      'The Waydroid session did not start within 90 seconds. See "Waydroid: Show Extension Log".',
    );
  }

  private setTransition(transition: Transition): void {
    this.update({ transition });
  }

  private update(patch: Partial<WaydroidState>): void {
    const next = { ...this.state, ...patch };
    const changed = JSON.stringify(next) !== JSON.stringify(this.state);
    this.state = next;
    if (next.session.kind === 'stopped') {
      // Warn again about the adb prompt after the next start.
      this.warnedUnauthorized = false;
    }
    if (changed) {
      this.publishContext();
      this.changeEmitter.fire(next);
    }
  }

  /** Mirrors the state into context keys used by `when` clauses in package.json. */
  private publishContext(): void {
    void vscode.commands.executeCommand('setContext', 'waydroid.state', this.state.session.kind);
    void vscode.commands.executeCommand('setContext', 'waydroid.adbConnected', this.state.adb === 'device');
  }

  private scheduleNextPoll(): void {
    if (this.disposed) {
      return;
    }
    clearTimeout(this.pollTimer);
    const interval = vscode.window.state.focused
      ? readConfig().pollIntervalMs
      : Math.max(BACKGROUND_POLL_MS, readConfig().pollIntervalMs);
    this.pollTimer = setTimeout(() => void this.refresh(), interval);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function lastLine(text: string): string | undefined {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .pop();
}
