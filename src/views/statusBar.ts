import * as vscode from 'vscode';
import { disposeAll, type DisposableLike } from '../util/disposable';
import { readConfig } from '../config';
import type { WaydroidController, WaydroidState } from '../controller';

/** Shows the session state in the status bar; clicking it opens the actions menu. */
export class WaydroidStatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem(
    'waydroid.status',
    vscode.StatusBarAlignment.Left,
    50,
  );
  private readonly disposables: DisposableLike[] = [this.item];

  constructor(controller: WaydroidController) {
    this.item.name = 'Waydroid';
    this.item.command = 'waydroid.showMenu';
    this.disposables.push(
      controller.onDidChangeState((state) => {
        this.render(state);
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('waydroid.statusBar.enabled')) {
          this.render(controller.current);
        }
      }),
    );
    this.render(controller.current);
  }

  dispose(): void {
    disposeAll(this.disposables);
  }

  private render(state: WaydroidState): void {
    if (!readConfig().showStatusBar) {
      this.item.hide();
      return;
    }
    const { text, tooltip, warning } = describe(state);
    this.item.text = text;
    this.item.tooltip = tooltip;
    this.item.backgroundColor = warning
      ? new vscode.ThemeColor('statusBarItem.warningBackground')
      : undefined;
    this.item.show();
  }
}

function describe(state: WaydroidState): { text: string; tooltip: string; warning: boolean } {
  if (state.transition === 'starting') {
    return { text: '$(loading~spin) Waydroid', tooltip: 'Starting the Waydroid session…', warning: false };
  }
  if (state.transition === 'stopping') {
    return { text: '$(loading~spin) Waydroid', tooltip: 'Stopping the Waydroid session…', warning: false };
  }
  const session = state.session;
  switch (session.kind) {
    case 'unavailable':
      return {
        text: '$(warning) Waydroid',
        tooltip: [session.reason, session.hint].filter(Boolean).join('\n'),
        warning: true,
      };
    case 'stopped':
      return {
        text: '$(circle-outline) Waydroid',
        tooltip: 'Waydroid session stopped. Click for actions.',
        warning: false,
      };
    case 'frozen':
      return {
        text: '$(debug-pause) Waydroid',
        tooltip: 'Waydroid is frozen (idle). Click for actions.',
        warning: false,
      };
    case 'running': {
      const adb =
        state.adb === 'device'
          ? 'adb connected'
          : state.adb === 'unauthorized'
            ? 'adb waiting for the "Allow USB debugging" prompt'
            : 'adb not connected';
      return {
        text:
          state.adb === 'device'
            ? '$(device-mobile) Waydroid'
            : '$(device-mobile) Waydroid $(debug-disconnect)',
        tooltip: `Waydroid running${state.ipAddress ? ` at ${state.ipAddress}` : ''}\n${adb}`,
        warning: state.adb === 'unauthorized',
      };
    }
  }
}
