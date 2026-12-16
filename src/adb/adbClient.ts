import type { ChildProcess } from 'node:child_process';
import type { Logger } from '../util/logger';
import { CommandFailedError, type ProcessRunner } from '../util/process';
import { buildShellCommand } from './shell';

/** What `adb get-state` reports, plus `disconnected` when the device is unknown to adb. */
export type AdbDeviceState = 'device' | 'offline' | 'unauthorized' | 'disconnected';

/** Thin wrapper around the host's `adb` program, always targeting one serial. */
export class AdbClient {
  constructor(
    private readonly runner: ProcessRunner,
    private readonly logger: Logger,
    private readonly adbPath: () => string,
  ) {}

  async version(): Promise<string> {
    const { stdout } = await this.adb(['version'], 10_000);
    return stdout.split('\n')[0]?.trim() ?? '';
  }

  /** Connects over TCP. adb reports most failures on stdout with exit code 0. */
  async connect(serial: string): Promise<void> {
    const { stdout } = await this.adb(['connect', serial], 15_000);
    if (!/\b(connected to|already connected)\b/.test(stdout)) {
      throw new Error(`adb could not connect to ${serial}: ${stdout.trim() || 'no reply'}`);
    }
    this.logger.info(`adb connected to ${serial}`);
  }

  async disconnect(serial: string): Promise<void> {
    await this.adb(['disconnect', serial], 10_000);
  }

  async getState(serial: string): Promise<AdbDeviceState> {
    try {
      const { stdout } = await this.adb(['-s', serial, 'get-state'], 5_000);
      const state = stdout.trim();
      return state === 'device' || state === 'offline' || state === 'unauthorized' ? state : 'disconnected';
    } catch (error) {
      const text = error instanceof CommandFailedError ? error.stderr : String(error);
      if (text.includes('unauthorized')) {
        return 'unauthorized';
      }
      if (text.includes('offline')) {
        return 'offline';
      }
      return 'disconnected';
    }
  }

  /** Runs a command in the device shell; arguments are quoted for that shell. */
  async shell(serial: string, args: readonly string[], timeoutMs = 30_000): Promise<string> {
    const { stdout } = await this.adb(['-s', serial, 'shell', buildShellCommand(args)], timeoutMs);
    return stdout;
  }

  /** Runs a command and returns its raw binary output (no newline translation). */
  async execOut(serial: string, args: readonly string[], timeoutMs = 30_000): Promise<Buffer> {
    return this.runner.runBinary(this.adbPath(), ['-s', serial, 'exec-out', buildShellCommand(args)], {
      timeoutMs,
    });
  }

  /** Installs or updates an APK, allowing test-only debug builds. */
  async install(serial: string, apkPath: string): Promise<void> {
    const { stdout, stderr } = await this.adb(['-s', serial, 'install', '-r', '-t', apkPath], 5 * 60_000);
    if (!/\bSuccess\b/.test(stdout)) {
      const failure = /Failure[^\n]*/.exec(`${stdout}\n${stderr}`)?.[0];
      throw new Error(`Installing ${apkPath} failed: ${failure ?? (stderr.trim() || stdout.trim())}`);
    }
  }

  async uninstall(serial: string, packageName: string): Promise<void> {
    const { stdout } = await this.adb(['-s', serial, 'uninstall', packageName], 60_000);
    if (!/\bSuccess\b/.test(stdout)) {
      throw new Error(`Uninstalling ${packageName} failed: ${stdout.trim()}`);
    }
  }

  /** Starts `adb logcat`; the caller reads its output and kills it when done. */
  spawnLogcat(serial: string, args: readonly string[]): ChildProcess {
    return this.runner.spawn(this.adbPath(), ['-s', serial, 'logcat', ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  private adb(args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
    return this.runner.run(this.adbPath(), args, { timeoutMs });
  }
}
