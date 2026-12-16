import * as path from 'node:path';
import * as vscode from 'vscode';
import { isValidPackageName } from '../adb/shell';
import type { WaydroidController } from '../controller';
import { CancelledError } from '../errors';
import type { LogcatPanel } from '../logcatPanel';
import type { AppItem, AppsTreeProvider } from '../views/appsTree';
import { registerCommand } from './registerCommand';

export function registerAppCommands(
  controller: WaydroidController,
  apps: AppsTreeProvider,
  logcat: LogcatPanel,
  logger: vscode.LogOutputChannel,
): vscode.Disposable[] {
  return [
    registerCommand(logger, 'waydroid.installApk', async (uri?: vscode.Uri, selected?: vscode.Uri[]) => {
      const files = await pickApks(uri, selected);
      const serial = await controller.ensureDevice();
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Waydroid', cancellable: false },
        async (progress) => {
          for (const file of files) {
            progress.report({ message: `Installing ${path.basename(file.fsPath)}…` });
            await controller.adb.install(serial, file.fsPath);
            logger.info(`Installed ${file.fsPath}`);
          }
        },
      );
      const names = files.map((file) => path.basename(file.fsPath));
      void vscode.window.showInformationMessage(
        names.length === 1 ? `Installed ${names.join('')}.` : `Installed ${names.length} APKs.`,
      );
      await apps.reload();
    }),

    registerCommand(logger, 'waydroid.refreshApps', () => apps.reload()),

    registerCommand(logger, 'waydroid.app.launch', async (item?: AppItem) => {
      const packageName = await resolvePackage(item, apps);
      await controller.ensureDevice();
      await controller.waydroid.launchApp(packageName);
    }),

    registerCommand(logger, 'waydroid.app.stop', async (item?: AppItem) => {
      const packageName = await resolvePackage(item, apps);
      await controller.adb.shell(await controller.ensureDevice(), ['am', 'force-stop', packageName]);
    }),

    registerCommand(logger, 'waydroid.app.clearData', async (item?: AppItem) => {
      const packageName = await resolvePackage(item, apps);
      await confirm(`Clear all data of ${packageName}? This cannot be undone.`, 'Clear Data');
      const output = await controller.adb.shell(await controller.ensureDevice(), [
        'pm',
        'clear',
        packageName,
      ]);
      if (!output.includes('Success')) {
        throw new Error(`Clearing data of ${packageName} failed: ${output.trim()}`);
      }
      void vscode.window.showInformationMessage(`Cleared the data of ${packageName}.`);
    }),

    registerCommand(logger, 'waydroid.app.uninstall', async (item?: AppItem) => {
      const packageName = await resolvePackage(item, apps);
      await confirm(`Uninstall ${packageName}?`, 'Uninstall');
      await controller.adb.uninstall(await controller.ensureDevice(), packageName);
      void vscode.window.showInformationMessage(`Uninstalled ${packageName}.`);
      await apps.reload();
    }),

    registerCommand(logger, 'waydroid.app.logcat', async (item?: AppItem) => {
      await logcat.show(await resolvePackage(item, apps));
    }),

    registerCommand(logger, 'waydroid.app.copyPackageName', async (item?: AppItem) => {
      await vscode.env.clipboard.writeText(await resolvePackage(item, apps));
    }),

    registerCommand(logger, 'waydroid.logcat.show', () => logcat.show()),
    registerCommand(logger, 'waydroid.logcat.stop', () => {
      logcat.stop();
    }),
    registerCommand(logger, 'waydroid.logcat.clear', () => logcat.clear()),
  ];
}

async function pickApks(
  uri: vscode.Uri | undefined,
  selected: vscode.Uri[] | undefined,
): Promise<vscode.Uri[]> {
  const fromExplorer = (selected?.length ? selected : uri ? [uri] : []).filter((file) =>
    file.fsPath.toLowerCase().endsWith('.apk'),
  );
  if (fromExplorer.length > 0) {
    return fromExplorer;
  }
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: true,
    filters: { 'Android packages': ['apk'] },
    openLabel: 'Install',
    title: 'Install APK on Waydroid',
  });
  if (!picked?.length) {
    throw new CancelledError();
  }
  return picked;
}

/** Uses the tree item when the command came from the Apps view, otherwise asks. */
async function resolvePackage(item: AppItem | undefined, apps: AppsTreeProvider): Promise<string> {
  if (item) {
    return item.app.packageName;
  }
  const known = apps
    .getChildren()
    .map((child) => ({ label: child.app.name, description: child.app.packageName }));
  const picked = known.length
    ? (await vscode.window.showQuickPick(known, { placeHolder: 'Choose an app' }))?.description
    : await vscode.window.showInputBox({
        prompt: 'Package name',
        placeHolder: 'com.example.app',
        validateInput: (value) => (isValidPackageName(value) ? undefined : 'Not a valid package name'),
      });
  if (!picked) {
    throw new CancelledError();
  }
  return picked;
}

async function confirm(message: string, action: string): Promise<void> {
  const choice = await vscode.window.showWarningMessage(message, { modal: true }, action);
  if (choice !== action) {
    throw new CancelledError();
  }
}
