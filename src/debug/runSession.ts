import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { DebugSession, InitializedEvent, OutputEvent, TerminatedEvent } from '@vscode/debugadapter';
import type { DebugProtocol } from '@vscode/debugprotocol';
import * as vscode from 'vscode';
import { LogcatStream } from '../adb/logcatStream';
import { readConfig } from '../config';
import type { WaydroidController } from '../controller';
import { errorMessage } from '../util/logger';
import { DEBUG_TYPE, findNewestApk, type WaydroidLaunchConfig } from './launchConfig';

/**
 * A "run" session for the Debug view: it installs and launches the app, streams its
 * logcat to the Debug Console and ends when the app exits. It does not attach a
 * debugger, so breakpoints are not supported; the app runs exactly as on a device.
 *
 * Runs inside the extension host (an inline debug adapter), so it can use the shared
 * controller and the VS Code API directly.
 */
export class WaydroidRunSession extends DebugSession {
  private logcat: LogcatStream | undefined;
  private serial: string | undefined;
  private config: WaydroidLaunchConfig | undefined;
  private ended = false;

  constructor(
    private readonly controller: WaydroidController,
    private readonly logger: vscode.LogOutputChannel,
    private readonly folder: vscode.WorkspaceFolder | undefined,
  ) {
    super();
  }

  protected override initializeRequest(response: DebugProtocol.InitializeResponse): void {
    response.body = {
      ...response.body,
      supportsConfigurationDoneRequest: true,
      supportsTerminateRequest: true,
    };
    this.sendResponse(response);
    this.sendEvent(new InitializedEvent());
  }

  // The adapter base class expects synchronous handlers, so each one starts its async
  // work and answers the request when that finishes.
  protected override launchRequest(
    response: DebugProtocol.LaunchResponse,
    args: DebugProtocol.LaunchRequestArguments,
  ): void {
    const config = args as WaydroidLaunchConfig;
    this.config = config;
    this.launch(config).then(
      () => {
        this.sendResponse(response);
      },
      (error: unknown) => {
        const message = errorMessage(error);
        this.logger.error(`Launch failed: ${message}`);
        // Pass the text as a variable so braces in it are not read as placeholders.
        this.sendErrorResponse(response, {
          id: 1,
          format: '{message}',
          variables: { message },
          showUser: true,
        });
      },
    );
  }

  protected override threadsRequest(response: DebugProtocol.ThreadsResponse): void {
    // No debugger is attached, so there are no threads to show.
    response.body = { threads: [] };
    this.sendResponse(response);
  }

  protected override terminateRequest(response: DebugProtocol.TerminateResponse): void {
    void this.shutDown().finally(() => {
      this.sendResponse(response);
      this.end();
    });
  }

  protected override disconnectRequest(response: DebugProtocol.DisconnectResponse): void {
    void this.shutDown().finally(() => {
      this.sendResponse(response);
    });
  }

  private async launch(config: WaydroidLaunchConfig): Promise<void> {
    const packageName = config.package;
    if (!packageName) {
      throw new Error('The launch configuration has no "package".');
    }

    if (!this.controller.isRunning || this.controller.current.adb !== 'device') {
      this.print('Starting Waydroid…');
      await this.controller.startSession();
    }
    const serial = await this.controller.ensureDevice();
    this.serial = serial;

    if (config.install !== false) {
      const apk = await this.resolveApk(config.apk);
      this.print(`Installing ${apk}…`);
      await this.controller.adb.install(serial, apk);
    }
    if (config.clearData) {
      this.print(`Clearing data of ${packageName}…`);
      await this.controller.adb.shell(serial, ['pm', 'clear', packageName]);
    }

    // Stop any running copy so the launch starts the freshly installed code.
    await this.controller.adb.shell(serial, ['am', 'force-stop', packageName]);
    await this.startLogcat(serial, packageName, config);

    this.print(`Launching ${packageName}…`);
    if (config.activity) {
      const activity = config.activity.includes('/') ? config.activity : `${packageName}/${config.activity}`;
      const output = await this.controller.adb.shell(serial, ['am', 'start', '-n', activity]);
      if (output.includes('Error')) {
        throw new Error(output.trim());
      }
    } else {
      await this.controller.waydroid.launchApp(packageName);
    }
  }

  private async startLogcat(
    serial: string,
    packageName: string,
    config: WaydroidLaunchConfig,
  ): Promise<void> {
    const showLogcat = config.logcat !== false;
    this.logcat = new LogcatStream(this.controller.adb, this.logger, {
      serial,
      packageName,
      minLevel: config.logLevel ?? readConfig().logcatMinLevel,
      tail: 1,
      onLine: (line, entry) => {
        if (showLogcat) {
          const isError =
            entry !== undefined && (entry.level === 'E' || entry.level === 'F' || entry.level === 'A');
          this.sendEvent(new OutputEvent(`${line}\n`, isError ? 'stderr' : 'stdout'));
        }
      },
      // The session ends when the app does, like a program run from a terminal.
      onProcessExit: () => {
        this.print(`${packageName} exited.`);
        this.end();
      },
      onStreamEnd: (reason) => {
        if (!this.ended) {
          this.print(`logcat stopped: ${reason}`);
        }
      },
    });
    await this.logcat.start();
  }

  private async resolveApk(configured: string | undefined): Promise<string> {
    if (configured) {
      const apk =
        path.isAbsolute(configured) || !this.folder
          ? configured
          : path.join(this.folder.uri.fsPath, configured);
      if (!existsSync(apk)) {
        throw new Error(`APK not found: ${apk}. Build the app first, or check "apk" in launch.json.`);
      }
      return apk;
    }
    const newest = await findNewestApk(this.folder);
    if (!newest) {
      throw new Error(
        'No APK found under a build "outputs" folder. Build the app first (for example with a "preLaunchTask"), or set "apk" in launch.json.',
      );
    }
    return newest;
  }

  private async shutDown(): Promise<void> {
    this.logcat?.stop();
    this.logcat = undefined;
    if (this.serial && this.config?.package && this.config.stopOnExit !== false) {
      await this.controller.adb
        .shell(this.serial, ['am', 'force-stop', this.config.package], 10_000)
        .catch((error: unknown) => {
          this.logger.debug(`force-stop on exit failed: ${errorMessage(error)}`);
        });
    }
  }

  private end(): void {
    if (!this.ended) {
      this.ended = true;
      this.logcat?.stop();
      this.sendEvent(new TerminatedEvent());
    }
  }

  private print(message: string): void {
    this.logger.info(message);
    this.sendEvent(new OutputEvent(`${message}\n`, 'console'));
  }
}

export class WaydroidDebugAdapterFactory implements vscode.DebugAdapterDescriptorFactory {
  constructor(
    private readonly controller: WaydroidController,
    private readonly logger: vscode.LogOutputChannel,
  ) {}

  createDebugAdapterDescriptor(session: vscode.DebugSession): vscode.DebugAdapterDescriptor {
    if (session.type !== DEBUG_TYPE) {
      throw new Error(`Unexpected debug type ${session.type}`);
    }
    return new vscode.DebugAdapterInlineImplementation(
      // @vscode/debugadapter sessions implement vscode.DebugAdapter structurally; this is
      // the documented way to run an adapter inside the extension host.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
      new WaydroidRunSession(this.controller, this.logger, session.workspaceFolder),
    );
  }
}
