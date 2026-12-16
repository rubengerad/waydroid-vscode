import * as vscode from 'vscode';
import { AdbClient } from './adb/adbClient';
import { ApkActions } from './apk/apkActions';
import { APK_EDITOR_VIEW_TYPE, ApkEditorProvider } from './apk/apkEditor';
import { registerApkCommands } from './commands/apkCommands';
import { registerAppCommands } from './commands/appCommands';
import { registerDeviceCommands } from './commands/deviceCommands';
import { registerCommand } from './commands/registerCommand';
import { registerSessionCommands } from './commands/sessionCommands';
import { readConfig } from './config';
import { WaydroidController } from './controller';
import { DEBUG_TYPE, WaydroidConfigurationProvider } from './debug/launchConfig';
import { WaydroidDebugAdapterFactory } from './debug/runSession';
import { checkSetup } from './diagnostics';
import { LogcatPanel } from './logcatPanel';
import { ProcessRunner } from './util/process';
import { AppsTreeProvider } from './views/appsTree';
import { ControlsTreeProvider } from './views/controlsTree';
import { WaydroidStatusBar } from './views/statusBar';
import { WaydroidClient } from './waydroid/waydroidClient';

export function activate(context: vscode.ExtensionContext): void {
  const logger = vscode.window.createOutputChannel('Waydroid', { log: true });
  context.subscriptions.push(logger);
  logger.info(
    `Waydroid Tools ${(context.extension.packageJSON as { version?: string }).version ?? '?'} activating`,
  );

  const runner = new ProcessRunner(logger);
  const waydroid = new WaydroidClient(runner, logger, () => readConfig().waydroidPath);
  const adb = new AdbClient(runner, logger, () => readConfig().adbPath);

  context.subscriptions.push(
    registerCommand(logger, 'waydroid.checkSetup', () => checkSetup(waydroid, adb, logger)),
  );

  if (process.platform !== 'linux') {
    // Waydroid is Linux-only. Keep the setup check so users learn why nothing works.
    logger.warn(`Waydroid is not available on ${process.platform}; only "Check Setup" is enabled.`);
    return;
  }

  const controller = new WaydroidController(waydroid, adb, logger, context.logUri);
  const apps = new AppsTreeProvider(controller, logger);
  const logcat = new LogcatPanel(controller, logger);
  const configurations = new WaydroidConfigurationProvider();
  const apkActions = new ApkActions(controller, logger);

  context.subscriptions.push(
    controller,
    apps,
    logcat,
    new WaydroidStatusBar(controller),
    vscode.window.registerTreeDataProvider('waydroid.apps', apps),
    vscode.window.registerTreeDataProvider('waydroid.controls', new ControlsTreeProvider()),
    vscode.debug.registerDebugConfigurationProvider(DEBUG_TYPE, configurations),
    // Also list "Run on Waydroid" in the Run and Debug picker without a launch.json.
    vscode.debug.registerDebugConfigurationProvider(
      DEBUG_TYPE,
      { provideDebugConfigurations: (folder) => configurations.provideDebugConfigurations(folder) },
      vscode.DebugConfigurationProviderTriggerKind.Dynamic,
    ),
    vscode.debug.registerDebugAdapterDescriptorFactory(
      DEBUG_TYPE,
      new WaydroidDebugAdapterFactory(controller, logger),
    ),
    ...registerSessionCommands(controller, logger),
    ...registerAppCommands(controller, apps, logcat, logger),
    ...registerDeviceCommands(controller, logger),
    ...registerApkCommands(apkActions, apps, logger),
    // Opening an .apk shows its details with Install and Launch buttons.
    vscode.window.registerCustomEditorProvider(
      APK_EDITOR_VIEW_TYPE,
      new ApkEditorProvider(context.extensionUri, controller, apkActions, logger),
      { webviewOptions: { retainContextWhenHidden: false }, supportsMultipleEditorsPerDocument: true },
    ),
  );

  controller.start();
}

export function deactivate(): void {
  // Everything is disposed through context.subscriptions. The Waydroid session keeps
  // running on purpose: it belongs to the user, not to this VS Code window.
}
