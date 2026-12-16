import type { ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Logger } from '../util/logger';
import type { AdbClient } from './adbClient';
import { isAtLeast, parseLogcatLine, parsePidList, type LogcatEntry, type LogLevel } from './logcatParser';

const PID_POLL_INTERVAL_MS = 2_000;
/** Consecutive empty `pidof` polls before the app counts as exited; rides out restarts. */
const MISSING_POLLS_BEFORE_EXIT = 2;

export interface LogcatStreamOptions {
  serial: string;
  /** Only show lines from this app's processes. */
  packageName?: string;
  minLevel: LogLevel;
  /** How many existing lines to print first (`logcat -T`). */
  tail: number;
  onLine: (line: string, entry: LogcatEntry | undefined) => void;
  /** Called once when a filtered app's process goes away. */
  onProcessExit?: () => void;
  /** Called when `adb logcat` itself stops, e.g. because the device went away. */
  onStreamEnd?: (reason: string) => void;
}

/**
 * Follows `adb logcat`, filtering by level and, optionally, by app.
 *
 * logcat can only filter by process id, and an app gets a new one every time it starts,
 * so the app's process ids are polled with `pidof` and lines are filtered here.
 */
export class LogcatStream {
  private child: ChildProcess | undefined;
  private pidTimer: NodeJS.Timeout | undefined;
  private pids = new Set<number>();
  private seenProcess = false;
  private missingPolls = 0;
  private stopped = false;

  constructor(
    private readonly adb: AdbClient,
    private readonly logger: Logger,
    private readonly options: LogcatStreamOptions,
  ) {}

  async start(): Promise<void> {
    if (this.options.packageName) {
      // Resolve the pids before reading, so the app's first lines are not dropped.
      await this.pollPids();
      this.pidTimer = setInterval(() => void this.pollPids(), PID_POLL_INTERVAL_MS);
    }

    const child = this.adb.spawnLogcat(this.options.serial, [
      '-v',
      'threadtime',
      '-T',
      String(this.options.tail),
    ]);
    this.child = child;

    if (!child.stdout) {
      throw new Error('adb logcat started without an output stream.');
    }
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      this.handleLine(line);
    });

    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      this.logger.error(`logcat failed to start: ${error.message}`);
      this.finish(error.message);
    });
    child.on('close', (code) => {
      this.finish(stderr.trim() || `adb logcat exited with code ${code ?? '?'}`);
    });
  }

  stop(): void {
    this.stopped = true;
    if (this.pidTimer) {
      clearInterval(this.pidTimer);
      this.pidTimer = undefined;
    }
    if (this.child?.exitCode === null) {
      this.child.kill();
    }
    this.child = undefined;
  }

  private handleLine(line: string): void {
    const entry = parseLogcatLine(line);
    if (!entry) {
      // Separators such as "--------- beginning of main" only make sense unfiltered.
      if (!this.options.packageName && line.trim() !== '') {
        this.options.onLine(line, undefined);
      }
      return;
    }
    if (!isAtLeast(entry.level, this.options.minLevel)) {
      return;
    }
    if (this.options.packageName && !this.pids.has(entry.pid)) {
      return;
    }
    this.options.onLine(line, entry);
  }

  private async pollPids(): Promise<void> {
    const packageName = this.options.packageName;
    if (!packageName) {
      return;
    }
    // pidof exits with 1 when nothing matches, which simply means "no process".
    const output = await this.adb
      .shell(this.options.serial, ['pidof', packageName], 5_000)
      .catch((error: unknown) => {
        this.logger.trace(`pidof ${packageName}: ${String(error)}`);
        return '';
      });
    if (this.stopped) {
      return;
    }
    const pids = parsePidList(output);

    if (pids.length > 0) {
      // Keep old pids so lines still in flight from a process that just died are shown.
      pids.forEach((pid) => this.pids.add(pid));
      this.seenProcess = true;
      this.missingPolls = 0;
      return;
    }
    if (this.seenProcess && ++this.missingPolls === MISSING_POLLS_BEFORE_EXIT) {
      this.logger.info(`${packageName} is no longer running`);
      this.options.onProcessExit?.();
    }
  }

  private finish(reason: string): void {
    const wasStopped = this.stopped;
    this.stop();
    if (!wasStopped) {
      this.options.onStreamEnd?.(reason);
    }
  }
}
