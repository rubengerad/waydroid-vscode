import { readFile } from 'node:fs/promises';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import type { Logger } from '../util/logger';
import { CommandFailedError, CommandNotFoundError, type ProcessRunner } from '../util/process';
import {
  parseAppList,
  parseBusctlSession,
  parseLeaseFile,
  parseStatusText,
  type AppInfo,
  type SessionInfo,
} from './parsers';

/** Where Waydroid's networking script makes dnsmasq store the container's lease. */
const LEASE_FILE = '/var/lib/misc/dnsmasq.waydroid0.leases';

const DBUS_NAME = 'id.waydro.Container';
const DBUS_PATH = '/ContainerManager';
const DBUS_INTERFACE = 'id.waydro.ContainerManager';

export type SessionStatus =
  | { kind: 'unavailable'; reason: string; hint?: string }
  | { kind: 'stopped' }
  | { kind: 'running' | 'frozen'; session: SessionInfo };

/**
 * Talks to Waydroid.
 *
 * State, freeze and unfreeze go through the container's D-Bus service (via `busctl`),
 * which any user may call and which needs no root. Everything else goes through the
 * `waydroid` command line, which is Waydroid's only other public interface.
 */
export class WaydroidClient {
  constructor(
    /** Shared with the controller, which spawns the nested compositor with it. */
    readonly runner: ProcessRunner,
    private readonly logger: Logger,
    private readonly waydroidPath: () => string,
  ) {}

  /** Reads the session state. Never throws: problems become an `unavailable` status. */
  async getStatus(): Promise<SessionStatus> {
    try {
      const { stdout } = await this.busctl(
        ['--json=short', 'call', DBUS_NAME, DBUS_PATH, DBUS_INTERFACE, 'GetSession'],
        5_000,
      );
      return toStatus(parseBusctlSession(stdout));
    } catch (error) {
      if (error instanceof CommandNotFoundError) {
        // Systems without systemd have no busctl; fall back to the slower CLI.
        return this.getStatusFromCli();
      }
      return describeDbusFailure(error);
    }
  }

  async freeze(): Promise<void> {
    await this.busctl(['call', DBUS_NAME, DBUS_PATH, DBUS_INTERFACE, 'Freeze'], 30_000);
  }

  async unfreeze(): Promise<void> {
    await this.busctl(['call', DBUS_NAME, DBUS_PATH, DBUS_INTERFACE, 'Unfreeze'], 30_000);
  }

  /**
   * Starts `waydroid session start` detached from VS Code.
   *
   * The session process must stay alive for Android to keep running, and Waydroid checks
   * that the process asking for a session is the session process itself, so it cannot
   * be started over D-Bus. Detaching keeps it running when VS Code closes.
   */
  spawnSession(options: SpawnOptions): ChildProcess {
    const child = this.runner.spawn(this.waydroidPath(), ['session', 'start'], {
      ...options,
      detached: true,
    });
    child.unref();
    return child;
  }

  async stopSession(): Promise<void> {
    await this.waydroid(['session', 'stop'], 60_000);
  }

  async listApps(): Promise<AppInfo[]> {
    const { stdout } = await this.waydroid(['app', 'list'], 30_000);
    return parseAppList(stdout);
  }

  /** Launches through Waydroid, which also applies its window-mode settings. */
  async launchApp(packageName: string): Promise<void> {
    await this.waydroid(['app', 'launch', packageName], 30_000);
  }

  async openIntent(action: string, uri: string): Promise<void> {
    await this.waydroid(['app', 'intent', action, uri], 30_000);
  }

  async showFullUi(): Promise<void> {
    await this.waydroid(['show-full-ui'], 30_000);
  }

  async getProp(key: string): Promise<string> {
    const { stdout } = await this.waydroid(['prop', 'get', key], 15_000);
    return stdout.trim();
  }

  async setProp(key: string, value: string): Promise<void> {
    await this.waydroid(['prop', 'set', key, value], 15_000);
  }

  async version(): Promise<string> {
    const { stdout } = await this.waydroid(['--version'], 10_000);
    return stdout.trim();
  }

  /** Returns the raw `waydroid status` output, used by the setup check. */
  async statusText(): Promise<string> {
    const { stdout } = await this.waydroid(['status'], 15_000);
    return stdout;
  }

  /** Finds the container's IP address from the DHCP lease, then from `waydroid status`. */
  async getIpAddress(): Promise<string | undefined> {
    try {
      const ip = parseLeaseFile(await readFile(LEASE_FILE, 'utf8'));
      if (ip) {
        return ip;
      }
    } catch (error) {
      this.logger.debug(`Could not read ${LEASE_FILE}: ${String(error)}`);
    }
    try {
      return parseStatusText(await this.statusText())?.ipAddress;
    } catch (error) {
      this.logger.debug(`Could not read the IP address from waydroid status: ${String(error)}`);
      return undefined;
    }
  }

  private async getStatusFromCli(): Promise<SessionStatus> {
    try {
      const text = await this.statusText();
      if (/not initialized/i.test(text)) {
        return notInitialized();
      }
      return toStatus(parseStatusText(text));
    } catch (error) {
      if (error instanceof CommandNotFoundError) {
        return {
          kind: 'unavailable',
          reason: 'Waydroid is not installed.',
          hint: 'Install Waydroid, or set "waydroid.waydroidPath".',
        };
      }
      return { kind: 'unavailable', reason: `Could not read the Waydroid status: ${String(error)}` };
    }
  }

  /**
   * Runs the `waydroid` CLI. Many failures in it are only logged and still exit with 0,
   * so stderr lines that Waydroid logs as errors are treated as failures too.
   */
  private async waydroid(args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
    const result = await this.runner.run(this.waydroidPath(), args, { timeoutMs });
    const reported = findReportedError(`${result.stderr}\n${result.stdout}`);
    if (reported) {
      throw new Error(reported);
    }
    return result;
  }

  private busctl(args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
    return this.runner.run('busctl', ['--system', ...args], { timeoutMs });
  }
}

function toStatus(session: SessionInfo | undefined): SessionStatus {
  if (!session) {
    return { kind: 'stopped' };
  }
  switch (session.containerState) {
    case 'RUNNING':
      return { kind: 'running', session };
    case 'FROZEN':
      return { kind: 'frozen', session };
    default:
      // A session is registered but the container is stopped or between states.
      return { kind: 'stopped' };
  }
}

function notInitialized(): SessionStatus {
  return {
    kind: 'unavailable',
    reason: 'Waydroid is not initialized.',
    hint: 'Run "sudo waydroid init" in a terminal.',
  };
}

/** Turns a failed D-Bus call into a status with a useful explanation. */
function describeDbusFailure(error: unknown): SessionStatus {
  const text = error instanceof CommandFailedError ? `${error.stderr}\n${error.stdout}` : String(error);
  if (/not initialized/i.test(text)) {
    return notInitialized();
  }
  if (/was not provided by any \.service files|ServiceUnknown|NameHasNoOwner/i.test(text)) {
    return {
      kind: 'unavailable',
      reason: 'The Waydroid container service is not running.',
      hint: 'Run "sudo systemctl enable --now waydroid-container" in a terminal.',
    };
  }
  return {
    kind: 'unavailable',
    reason: `Could not reach Waydroid over D-Bus: ${error instanceof Error ? error.message : text}`,
  };
}

/** Finds an error that the `waydroid` CLI logged without failing, e.g. "[12:00:00] WayDroid session is stopped". */
export function findReportedError(output: string): string | undefined {
  const patterns = [
    /WayDroid session is stopped/i,
    /Waydroid is not initialized/i,
    /Failed to (?:access|uninstall|unfreeze)[^\n]*/i,
    /WayDroid container is (?:not listening|STOPPED|FROZEN)[^\n]*/i,
    /Wayland socket[^\n]*/i,
    /XDG_RUNTIME_DIR is not set[^\n]*/i,
    /Session is already running/i,
    /ERROR: [^\n]*/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(output);
    if (match) {
      return match[0].replace(/^ERROR:\s*/, '').trim();
    }
  }
  return undefined;
}
