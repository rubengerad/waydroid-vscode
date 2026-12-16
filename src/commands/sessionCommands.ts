import * as vscode from 'vscode';
import type { WaydroidController } from '../controller';
import { SessionNotRunningError } from '../errors';
import { registerCommand } from './registerCommand';

const MULTI_WINDOW_PROP = 'persist.waydroid.multi_windows';

export function registerSessionCommands(
  controller: WaydroidController,
  logger: vscode.LogOutputChannel,
): vscode.Disposable[] {
  const startSession = (): Thenable<void> =>
    vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Waydroid' },
      (progress) => controller.startSession(progress),
    );

  return [
    registerCommand(logger, 'waydroid.startSession', startSession),

    registerCommand(logger, 'waydroid.stopSession', () =>
      vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Waydroid: Stopping the session…' },
        () => controller.stopSession(),
      ),
    ),

    registerCommand(logger, 'waydroid.restartSession', async () => {
      if (controller.isRunning) {
        await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: 'Waydroid: Stopping the session…' },
          () => controller.stopSession(),
        );
      }
      await startSession();
    }),

    registerCommand(logger, 'waydroid.freeze', async () => {
      await controller.waydroid.freeze();
      await controller.refresh();
    }),

    registerCommand(logger, 'waydroid.unfreeze', async () => {
      await controller.waydroid.unfreeze();
      await controller.refresh();
    }),

    registerCommand(logger, 'waydroid.showFullUi', async () => {
      // Without a session `waydroid show-full-ui` would start one in the foreground and
      // block, so the session is started the normal way first.
      if (!controller.isRunning) {
        await startSession();
      }
      await controller.waydroid.showFullUi();
    }),

    registerCommand(logger, 'waydroid.connectAdb', () =>
      vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Waydroid: Connecting adb…' },
        async () => {
          await controller.refresh();
          if (!controller.isRunning) {
            throw new SessionNotRunningError();
          }
          await controller.waitForAdb(30_000);
          void vscode.window.showInformationMessage(`adb connected to ${controller.serial ?? 'Waydroid'}.`);
        },
      ),
    ),

    registerCommand(logger, 'waydroid.toggleMultiWindow', async () => {
      if (!controller.isRunning) {
        throw new SessionNotRunningError();
      }
      const enabled = (await controller.waydroid.getProp(MULTI_WINDOW_PROP)) === 'true';
      await controller.waydroid.setProp(MULTI_WINDOW_PROP, enabled ? 'false' : 'true');
      const choice = await vscode.window.showInformationMessage(
        `Multi-window mode is now ${enabled ? 'off' : 'on'}. It takes effect after the session restarts.`,
        'Restart Now',
      );
      if (choice === 'Restart Now') {
        await vscode.commands.executeCommand('waydroid.restartSession');
      }
    }),

    registerCommand(logger, 'waydroid.showLog', () => {
      logger.show();
    }),

    registerCommand(logger, 'waydroid.showMenu', () => showActionsMenu(controller)),
  ];
}

/** The quick pick behind the status bar item, offering what fits the current state. */
async function showActionsMenu(controller: WaydroidController): Promise<void> {
  await controller.refresh();
  const kind = controller.current.session.kind;
  const running = kind === 'running' || kind === 'frozen';

  const items: (vscode.QuickPickItem & { command?: string })[] = [];
  if (kind === 'unavailable') {
    items.push({ label: '$(checklist) Check Setup', command: 'waydroid.checkSetup' });
  }
  if (kind === 'stopped') {
    items.push({ label: '$(play) Start Session', command: 'waydroid.startSession' });
  }
  if (running) {
    items.push(
      { label: '$(device-mobile) Show Full UI', command: 'waydroid.showFullUi' },
      { label: '$(output) Show Logcat', command: 'waydroid.logcat.show' },
      { label: '$(cloud-download) Install APK…', command: 'waydroid.installApk' },
      { label: '$(device-camera) Take Screenshot', command: 'waydroid.screenshot' },
    );
    if (controller.current.adb !== 'device') {
      items.push({ label: '$(plug) Connect adb', command: 'waydroid.connectAdb' });
    }
    items.push(
      kind === 'frozen'
        ? { label: '$(debug-continue) Unfreeze Container', command: 'waydroid.unfreeze' }
        : { label: '$(debug-pause) Freeze Container', command: 'waydroid.freeze' },
      { label: '$(debug-restart) Restart Session', command: 'waydroid.restartSession' },
      { label: '$(debug-stop) Stop Session', command: 'waydroid.stopSession' },
    );
  }
  items.push(
    { label: '', kind: vscode.QuickPickItemKind.Separator },
    { label: '$(checklist) Check Setup', command: 'waydroid.checkSetup' },
    { label: '$(output) Show Extension Log', command: 'waydroid.showLog' },
    { label: '$(gear) Settings', command: 'waydroid.openSettings' },
  );

  const picked = await vscode.window.showQuickPick(
    // Avoid listing Check Setup twice when the session is unavailable.
    items.filter(
      (item, index) => !item.command || items.findIndex((other) => other.command === item.command) === index,
    ),
    { placeHolder: describeState(controller) },
  );
  if (picked?.command === 'waydroid.openSettings') {
    await vscode.commands.executeCommand('workbench.action.openSettings', 'waydroid');
  } else if (picked?.command) {
    await vscode.commands.executeCommand(picked.command);
  }
}

function describeState(controller: WaydroidController): string {
  const { session, adb, ipAddress } = controller.current;
  switch (session.kind) {
    case 'unavailable':
      return session.reason;
    case 'stopped':
      return 'Waydroid session stopped';
    case 'frozen':
      return `Waydroid frozen${ipAddress ? ` (${ipAddress})` : ''}`;
    case 'running':
      return `Waydroid running${ipAddress ? ` at ${ipAddress}` : ''}, adb ${adb === 'device' ? 'connected' : adb}`;
  }
}
