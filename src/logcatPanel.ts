import * as vscode from 'vscode';
import { LogcatStream } from './adb/logcatStream';
import { readConfig } from './config';
import type { WaydroidController } from './controller';
import { errorMessage } from './util/logger';

/**
 * The "Waydroid Logcat" output channel. It uses the `log` language, so VS Code colors
 * levels, timestamps and tags. Only one stream runs at a time.
 */
export class LogcatPanel implements vscode.Disposable {
  private readonly channel = vscode.window.createOutputChannel('Waydroid Logcat', 'log');
  private stream: LogcatStream | undefined;

  constructor(
    private readonly controller: WaydroidController,
    private readonly logger: vscode.LogOutputChannel,
  ) {}

  /** Shows logcat for the whole device, or only for `packageName`. */
  async show(packageName?: string): Promise<void> {
    const serial = await this.controller.ensureDevice();
    this.stop();
    this.channel.clear();
    this.channel.appendLine(`--- logcat ${packageName ? `for ${packageName}` : 'for all processes'} ---`);
    this.channel.show(true);

    const stream = new LogcatStream(this.controller.adb, this.logger, {
      serial,
      packageName,
      minLevel: readConfig().logcatMinLevel,
      tail: packageName ? 1 : 300,
      onLine: (line) => {
        this.channel.appendLine(line);
      },
      onProcessExit: () => {
        this.channel.appendLine(
          `--- ${packageName ?? 'app'} is no longer running; waiting for it to start again ---`,
        );
      },
      onStreamEnd: (reason) => {
        this.channel.appendLine(`--- logcat stopped: ${reason} ---`);
        this.stream = undefined;
      },
    });
    this.stream = stream;
    try {
      await stream.start();
    } catch (error) {
      this.stream = undefined;
      throw new Error(`Could not start logcat: ${errorMessage(error)}`, { cause: error });
    }
  }

  stop(): void {
    this.stream?.stop();
    this.stream = undefined;
  }

  /** Clears the device's log buffers and the panel. */
  async clear(): Promise<void> {
    this.channel.clear();
    if (this.controller.serial && this.controller.current.adb === 'device') {
      await this.controller.adb.shell(this.controller.serial, ['logcat', '-c']);
    }
  }

  dispose(): void {
    this.stop();
    this.channel.dispose();
  }
}
