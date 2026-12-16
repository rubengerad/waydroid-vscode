import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { encodeInputText } from '../adb/shell';
import { readConfig } from '../config';
import type { WaydroidController } from '../controller';
import { CancelledError } from '../errors';
import { registerCommand } from './registerCommand';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

const KEYS: Record<string, string> = {
  'waydroid.key.home': 'KEYCODE_HOME',
  'waydroid.key.back': 'KEYCODE_BACK',
  'waydroid.key.recents': 'KEYCODE_APP_SWITCH',
  'waydroid.key.volumeUp': 'KEYCODE_VOLUME_UP',
  'waydroid.key.volumeDown': 'KEYCODE_VOLUME_DOWN',
};

/** Device controls. They all use adb, so they work without root. */
export function registerDeviceCommands(
  controller: WaydroidController,
  logger: vscode.LogOutputChannel,
): vscode.Disposable[] {
  const shell = async (...args: string[]): Promise<string> =>
    controller.adb.shell(await controller.ensureDevice(), args);

  const keyCommands = Object.entries(KEYS).map(([id, keyCode]) =>
    registerCommand(logger, id, () => shell('input', 'keyevent', keyCode)),
  );

  return [
    ...keyCommands,

    registerCommand(logger, 'waydroid.inputText', async () => {
      const text = await vscode.window.showInputBox({
        prompt: 'Text to type into the focused field in Waydroid',
        validateInput: (value) => {
          try {
            encodeInputText(value);
            return undefined;
          } catch (error) {
            return (error as Error).message;
          }
        },
      });
      if (text) {
        await shell('input', 'text', encodeInputText(text));
      }
    }),

    registerCommand(logger, 'waydroid.openUrl', async () => {
      const uri = await vscode.window.showInputBox({
        prompt: 'URL or deep link to open in Waydroid',
        placeHolder: 'https://example.com or myapp://path',
        validateInput: (value) =>
          /^[a-z][a-z0-9+.-]*:\S+$/i.test(value) ? undefined : 'Enter a URI with a scheme',
      });
      if (uri) {
        await controller.ensureDevice();
        await controller.waydroid.openIntent('android.intent.action.VIEW', uri);
      }
    }),

    registerCommand(logger, 'waydroid.screenshot', async () => {
      const serial = await controller.ensureDevice();
      const png = await controller.adb.execOut(serial, ['screencap', '-p']);
      if (png.length < 8 || !png.subarray(0, 4).equals(PNG_SIGNATURE)) {
        throw new Error('The screenshot came back empty or was not a PNG image.');
      }
      const target = await screenshotTarget();
      await vscode.workspace.fs.writeFile(target, png);
      logger.info(`Saved screenshot to ${target.fsPath}`);
      await vscode.commands.executeCommand('vscode.open', target, { preview: true });
    }),

    registerCommand(logger, 'waydroid.toggleDarkMode', async () => {
      const current = await shell('cmd', 'uimode', 'night');
      const isDark = /:\s*yes/i.test(current);
      await shell('cmd', 'uimode', 'night', isDark ? 'no' : 'yes');
      void vscode.window.setStatusBarMessage(`Waydroid: dark mode ${isDark ? 'off' : 'on'}`, 3000);
    }),

    registerCommand(logger, 'waydroid.setFontScale', async () => {
      const picked = await vscode.window.showQuickPick(
        ['0.85', '1.0', '1.15', '1.3', '1.5', '2.0'].map((scale) => ({
          label: scale === '1.0' ? '1.0 (default)' : scale,
          scale,
        })),
        { placeHolder: 'Font scale' },
      );
      if (picked) {
        await shell('settings', 'put', 'system', 'font_scale', picked.scale);
      }
    }),

    registerCommand(logger, 'waydroid.setRotation', async () => {
      const picked = await vscode.window.showQuickPick(
        [
          { label: 'Portrait', rotation: '0' },
          { label: 'Landscape', rotation: '1' },
          { label: 'Portrait (upside down)', rotation: '2' },
          { label: 'Landscape (reversed)', rotation: '3' },
          { label: 'Automatic', rotation: 'auto' },
        ],
        { placeHolder: "Screen rotation (apps and Waydroid's window mode decide whether it applies)" },
      );
      if (!picked) {
        return;
      }
      if (picked.rotation === 'auto') {
        await shell('settings', 'put', 'system', 'accelerometer_rotation', '1');
        return;
      }
      await shell('settings', 'put', 'system', 'accelerometer_rotation', '0');
      await shell('settings', 'put', 'system', 'user_rotation', picked.rotation);
    }),

    registerCommand(logger, 'waydroid.battery', async () => {
      const picked = await vscode.window.showQuickPick(
        [
          { label: 'Set Level…', action: 'level' },
          { label: 'Unplugged', description: 'battery is discharging', action: 'unplug' },
          { label: 'Charging (AC)', action: 'ac' },
          { label: 'Reset', description: 'go back to the real values', action: 'reset' },
        ],
        { placeHolder: 'Simulate the battery' },
      );
      switch (picked?.action) {
        case 'level': {
          const level = await vscode.window.showInputBox({
            prompt: 'Battery level (0–100)',
            validateInput: (value) =>
              /^(100|[1-9]?\d)$/.test(value) ? undefined : 'Enter a number from 0 to 100',
          });
          if (level) {
            await shell('dumpsys', 'battery', 'set', 'level', level);
          }
          break;
        }
        case 'unplug':
          await shell('dumpsys', 'battery', 'unplug');
          break;
        case 'ac':
          await shell('dumpsys', 'battery', 'set', 'ac', '1');
          break;
        case 'reset':
          await shell('dumpsys', 'battery', 'reset');
          break;
      }
    }),
  ];
}

/** Uses the configured folder, otherwise asks where to save. */
async function screenshotTarget(): Promise<vscode.Uri> {
  const fileName = `waydroid-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const configured = readConfig().screenshotFolder;

  if (configured) {
    const folder = configured.replace(/\$\{workspaceFolder\}/g, workspaceFolder ?? os.homedir());
    const folderUri = vscode.Uri.file(path.resolve(workspaceFolder ?? os.homedir(), folder));
    await vscode.workspace.fs.createDirectory(folderUri);
    return vscode.Uri.joinPath(folderUri, fileName);
  }

  const target = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.file(path.join(workspaceFolder ?? os.homedir(), fileName)),
    filters: { 'PNG image': ['png'] },
    title: 'Save Waydroid Screenshot',
  });
  if (!target) {
    throw new CancelledError();
  }
  return target;
}
