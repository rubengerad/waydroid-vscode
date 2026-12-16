import { stat } from 'node:fs/promises';
import * as vscode from 'vscode';
import type { LogLevel } from '../adb/logcatParser';
import { isValidPackageName } from '../adb/shell';
import { findApplicationId } from '../waydroid/parsers';

export const DEBUG_TYPE = 'waydroid';

/** The `launch` attributes declared in package.json. */
export interface WaydroidLaunchConfig extends vscode.DebugConfiguration {
  package?: string;
  apk?: string;
  activity?: string;
  install?: boolean;
  clearData?: boolean;
  stopOnExit?: boolean;
  logcat?: boolean;
  logLevel?: LogLevel;
}

const EXCLUDE = '{**/node_modules/**,**/.git/**}';

/**
 * Fills in launch configurations. F5 without a launch.json gets a working default,
 * and a missing package name is read from build.gradle or asked for.
 */
export class WaydroidConfigurationProvider implements vscode.DebugConfigurationProvider {
  async provideDebugConfigurations(
    folder: vscode.WorkspaceFolder | undefined,
  ): Promise<vscode.DebugConfiguration[]> {
    const packageName = await detectApplicationId(folder);
    return [
      {
        type: DEBUG_TYPE,
        request: 'launch',
        name: 'Run on Waydroid',
        ...(packageName ? { package: packageName } : {}),
      },
    ];
  }

  async resolveDebugConfiguration(
    folder: vscode.WorkspaceFolder | undefined,
    config: vscode.DebugConfiguration,
  ): Promise<vscode.DebugConfiguration | undefined> {
    // F5 with no launch.json arrives as an empty configuration.
    if (!config.type && !config.request && !config.name) {
      config = { type: DEBUG_TYPE, request: 'launch', name: 'Run on Waydroid' };
    }
    const launch = config as WaydroidLaunchConfig;
    if (!launch.package) {
      launch.package = (await detectApplicationId(folder)) ?? (await askForPackage());
      if (!launch.package) {
        return undefined; // cancelled
      }
    }
    if (!isValidPackageName(launch.package)) {
      void vscode.window.showErrorMessage(`"${launch.package}" is not a valid Android package name.`);
      return undefined;
    }
    return launch;
  }
}

/** Reads `applicationId` from the first build.gradle(.kts) that declares one. */
export async function detectApplicationId(
  folder: vscode.WorkspaceFolder | undefined,
): Promise<string | undefined> {
  const pattern = folder
    ? new vscode.RelativePattern(folder, '**/build.gradle{,.kts}')
    : '**/build.gradle{,.kts}';
  const files = await vscode.workspace.findFiles(pattern, EXCLUDE, 20);
  for (const file of files) {
    const text = Buffer.from(await vscode.workspace.fs.readFile(file)).toString('utf8');
    const id = findApplicationId(text);
    if (id) {
      return id;
    }
  }
  return undefined;
}

/** Picks the most recently built APK under any build `outputs` folder. */
export async function findNewestApk(folder: vscode.WorkspaceFolder | undefined): Promise<string | undefined> {
  const pattern = folder ? new vscode.RelativePattern(folder, '**/outputs/**/*.apk') : '**/outputs/**/*.apk';
  const files = await vscode.workspace.findFiles(pattern, EXCLUDE, 50);
  let newest: { path: string; mtime: number } | undefined;
  for (const file of files) {
    const info = await stat(file.fsPath).catch(() => undefined);
    if (info && (!newest || info.mtimeMs > newest.mtime)) {
      newest = { path: file.fsPath, mtime: info.mtimeMs };
    }
  }
  return newest?.path;
}

function askForPackage(): Thenable<string | undefined> {
  return vscode.window.showInputBox({
    title: 'Run on Waydroid',
    prompt: 'Package name (applicationId) of the app to run',
    placeHolder: 'com.example.app',
    validateInput: (value) => (isValidPackageName(value) ? undefined : 'Not a valid package name'),
  });
}
