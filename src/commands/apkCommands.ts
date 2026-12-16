import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ApkActions } from '../apk/apkActions';
import { CancelledError } from '../errors';
import type { AppsTreeProvider } from '../views/appsTree';
import { registerCommand } from './registerCommand';

export function registerApkCommands(
  actions: ApkActions,
  apps: AppsTreeProvider,
  logger: vscode.LogOutputChannel,
): vscode.Disposable[] {
  return [
    registerCommand(logger, 'waydroid.apk.installAndLaunch', async (uri?: vscode.Uri) => {
      const apkPath = uri?.fsPath ?? (await pickApk());
      const info = await actions.readInfo(apkPath);
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `Waydroid: ${path.basename(apkPath)}` },
        (progress) =>
          actions.install(apkPath, info, {
            launch: true,
            report: (message) => {
              progress.report({ message });
            },
          }),
      );
      await apps.reload();
    }),
  ];
}

async function pickApk(): Promise<string> {
  const picked = await vscode.window.showOpenDialog({
    filters: { 'Android packages': ['apk'] },
    openLabel: 'Install and Launch',
  });
  if (!picked?.[0]) {
    throw new CancelledError();
  }
  return picked[0].fsPath;
}
