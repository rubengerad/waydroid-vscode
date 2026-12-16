import { randomBytes } from 'node:crypto';
import { stat } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { WaydroidController } from '../controller';
import { SessionNotRunningError } from '../errors';
import { errorMessage } from '../util/logger';
import type { ApkActions, InstalledApp } from './apkActions';
import type { ApkManifest } from './manifest';

export const APK_EDITOR_VIEW_TYPE = 'waydroid.apkViewer';

class ApkDocument implements vscode.CustomDocument {
  constructor(
    readonly uri: vscode.Uri,
    readonly info: ApkManifest | undefined,
    readonly error: string | undefined,
    readonly sizeBytes: number,
  ) {}

  dispose(): void {
    // Nothing to release: the file is read once when the document opens.
  }
}

/** Messages the webview sends; anything else is ignored. */
type WebviewRequest =
  | { type: 'installAndLaunch' | 'install' | 'launch' | 'uninstall' | 'startSession' | 'refresh' }
  | { type: 'ready' };

/** What the webview shows besides the static APK facts. */
interface PanelState {
  session: 'running' | 'stopped' | 'unavailable';
  sessionDetail: string;
  installed: InstalledApp | undefined | null; // null: unknown (session not running)
  busy: boolean;
  message: string;
  error: boolean;
}

/**
 * Opens `.apk` files in a panel showing the app's package, version and SDK levels, with
 * buttons to install and launch it on Waydroid. Read-only: the APK is never modified.
 */
export class ApkEditorProvider implements vscode.CustomReadonlyEditorProvider<ApkDocument> {
  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly controller: WaydroidController,
    private readonly actions: ApkActions,
    private readonly logger: vscode.LogOutputChannel,
  ) {}

  async openCustomDocument(uri: vscode.Uri): Promise<ApkDocument> {
    const size = await stat(uri.fsPath)
      .then((info) => info.size)
      .catch(() => 0);
    try {
      return new ApkDocument(uri, await this.actions.readInfo(uri.fsPath), undefined, size);
    } catch (error) {
      this.logger.warn(`Could not read ${uri.fsPath}: ${errorMessage(error)}`);
      return new ApkDocument(uri, undefined, errorMessage(error), size);
    }
  }

  resolveCustomEditor(document: ApkDocument, panel: vscode.WebviewPanel): void {
    const mediaRoot = vscode.Uri.joinPath(this.extensionUri, 'media');
    panel.webview.options = { enableScripts: true, localResourceRoots: [mediaRoot] };
    panel.webview.html = renderHtml(panel.webview, mediaRoot, document);

    const state: PanelState = {
      session: 'stopped',
      sessionDetail: '',
      installed: null,
      busy: false,
      message: '',
      error: false,
    };
    const post = (): void => {
      void panel.webview.postMessage({ type: 'state', state });
    };

    const refresh = async (): Promise<void> => {
      const current = this.controller.current;
      state.session =
        current.session.kind === 'unavailable'
          ? 'unavailable'
          : this.controller.isRunning
            ? 'running'
            : 'stopped';
      state.sessionDetail =
        current.session.kind === 'unavailable'
          ? current.session.reason
          : this.controller.isRunning
            ? `Waydroid is running${current.ipAddress ? ` at ${current.ipAddress}` : ''}.`
            : 'The Waydroid session is stopped.';
      state.installed = null;
      if (document.info && this.controller.isRunning && current.adb === 'device') {
        state.installed = await this.actions
          .getInstalled(document.info.packageName)
          .catch((error: unknown) => {
            this.logger.debug(`Could not check whether the app is installed: ${errorMessage(error)}`);
            return null;
          });
      }
      post();
    };

    const run = async (work: (report: (message: string) => void) => Promise<string>): Promise<void> => {
      if (state.busy) {
        return;
      }
      state.busy = true;
      state.error = false;
      const report = (message: string): void => {
        state.message = message;
        post();
      };
      try {
        state.message = await work(report);
      } catch (error) {
        state.error = true;
        state.message = errorMessage(error);
        this.logger.error(`APK action failed for ${document.uri.fsPath}: ${state.message}`);
        if (error instanceof SessionNotRunningError) {
          state.message += ' Start the session first.';
        }
      } finally {
        state.busy = false;
        await refresh();
      }
    };

    const handle = async (request: WebviewRequest): Promise<void> => {
      const info = document.info;
      switch (request.type) {
        case 'ready':
        case 'refresh':
          await refresh();
          return;
        case 'startSession':
          await run(async (report) => {
            report('Starting Waydroid…');
            await this.controller.startSession({
              report: ({ message }) => {
                if (message) {
                  report(message);
                }
              },
            });
            return 'Waydroid is ready.';
          });
          return;
      }
      if (!info) {
        return;
      }
      switch (request.type) {
        case 'installAndLaunch':
        case 'install':
          await run(async (report) => {
            await this.actions.install(document.uri.fsPath, info, {
              launch: request.type === 'installAndLaunch',
              report,
            });
            return request.type === 'install' ? 'Installed.' : 'Installed and launched.';
          });
          return;
        case 'launch':
          await run(async (report) => {
            report(`Launching ${info.packageName}…`);
            await this.actions.launch(info.packageName);
            return 'Launched.';
          });
          return;
        case 'uninstall': {
          const choice = await vscode.window.showWarningMessage(
            `Uninstall ${info.packageName} from Waydroid?`,
            { modal: true },
            'Uninstall',
          );
          if (choice === 'Uninstall') {
            await run(async (report) => {
              report(`Uninstalling ${info.packageName}…`);
              await this.actions.uninstall(info.packageName);
              return 'Uninstalled.';
            });
          }
          return;
        }
      }
    };

    const subscriptions = [
      panel.webview.onDidReceiveMessage((message: unknown) => {
        if (isRequest(message)) {
          void handle(message);
        }
      }),
      // Keep the panel in step when the session starts or stops elsewhere.
      this.controller.onDidChangeState(() => {
        if (!state.busy) {
          void refresh();
        }
      }),
    ];
    panel.onDidDispose(() => {
      subscriptions.forEach((subscription) => {
        subscription.dispose();
      });
    });
  }
}

function isRequest(message: unknown): message is WebviewRequest {
  const type = (message as { type?: unknown } | null)?.type;
  return (
    typeof type === 'string' &&
    ['installAndLaunch', 'install', 'launch', 'uninstall', 'startSession', 'refresh', 'ready'].includes(type)
  );
}

function renderHtml(webview: vscode.Webview, mediaRoot: vscode.Uri, document: ApkDocument): string {
  const nonce = randomBytes(16).toString('base64');
  const icon = webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'icon.png'));
  const fileName = path.basename(document.uri.fsPath);
  const info = document.info;

  const rows: [string, string | undefined][] = info
    ? [
        ['Package', info.packageName],
        ['Version', formatVersion(info.versionName, info.versionCode)],
        ['Min SDK', info.minSdk?.toString()],
        ['Target SDK', info.targetSdk?.toString()],
        ['Launch activity', info.launchActivity ?? 'none (the app has no launcher icon)'],
        ['File size', formatSize(document.sizeBytes)],
        ['Path', document.uri.fsPath],
      ]
    : [['Path', document.uri.fsPath]];

  const table = rows
    .filter((row): row is [string, string] => row[1] !== undefined)
    .map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`)
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(fileName)}</title>
<style nonce="${nonce}">
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 24px; max-width: 760px; }
  header { display: flex; gap: 16px; align-items: center; margin-bottom: 20px; }
  header img { width: 56px; height: 56px; }
  h1 { font-size: 1.4em; margin: 0 0 4px; font-weight: 600; }
  .subtitle { color: var(--vscode-descriptionForeground); }
  table { border-collapse: collapse; margin: 16px 0; width: 100%; }
  th { text-align: left; font-weight: normal; color: var(--vscode-descriptionForeground); padding: 4px 16px 4px 0; white-space: nowrap; vertical-align: top; width: 1%; }
  td { padding: 4px 0; word-break: break-all; font-family: var(--vscode-editor-font-family); }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; margin: 16px 0; }
  button { font-family: inherit; font-size: inherit; padding: 6px 14px; border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; cursor: pointer;
           color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  button:hover { background: var(--vscode-button-secondaryHoverBackground); }
  button.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  button.primary:hover { background: var(--vscode-button-hoverBackground); }
  button:disabled { opacity: 0.5; cursor: default; }
  button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  .status { padding: 10px 12px; border-left: 3px solid var(--vscode-textLink-foreground); background: var(--vscode-textBlockQuote-background); margin: 12px 0; }
  .message { min-height: 1.4em; margin-top: 8px; }
  .message.error { color: var(--vscode-errorForeground); }
  .hidden { display: none; }
</style>
</head>
<body>
<header>
  <img src="${icon.toString()}" alt="">
  <div>
    <h1>${escapeHtml(info?.label ?? info?.packageName ?? fileName)}</h1>
    <div class="subtitle">${escapeHtml(fileName)}</div>
  </div>
</header>
${
  info
    ? `<table>${table}</table>
<div class="status" id="status" role="status">Checking Waydroid…</div>
<div class="actions">
  <button class="primary" data-action="installAndLaunch">Install and Launch</button>
  <button data-action="install">Install</button>
  <button data-action="launch" class="hidden">Launch</button>
  <button data-action="uninstall" class="hidden">Uninstall</button>
  <button data-action="startSession" class="hidden">Start Session</button>
</div>
<div class="message" id="message" aria-live="polite"></div>`
    : `<div class="status">This file could not be read as an APK: ${escapeHtml(document.error ?? 'unknown error')}</div>
<table>${table}</table>`
}
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const buttons = Array.from(document.querySelectorAll('button[data-action]'));
  const show = (action, visible) => buttons.find((b) => b.dataset.action === action)?.classList.toggle('hidden', !visible);
  for (const button of buttons) {
    button.addEventListener('click', () => vscode.postMessage({ type: button.dataset.action }));
  }
  window.addEventListener('message', (event) => {
    const message = event.data;
    if (message.type !== 'state') return;
    const s = message.state;
    const status = document.getElementById('status');
    if (!status) return;
    let text = s.sessionDetail;
    if (s.installed) {
      const version = [s.installed.versionName, s.installed.versionCode !== undefined ? '(' + s.installed.versionCode + ')' : ''].join(' ').trim();
      text += ' Installed' + (version ? ': version ' + version : '') + '.';
    } else if (s.installed === undefined) {
      text += ' Not installed yet.';
    }
    status.textContent = text;
    show('launch', !!s.installed);
    show('uninstall', !!s.installed);
    show('startSession', s.session === 'stopped');
    for (const button of buttons) button.disabled = s.busy || (s.session === 'unavailable' && button.dataset.action !== 'startSession');
    const messageEl = document.getElementById('message');
    messageEl.textContent = s.message;
    messageEl.classList.toggle('error', !!s.error);
  });
  vscode.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
}

function formatVersion(name: string | undefined, code: number | undefined): string | undefined {
  if (name === undefined && code === undefined) {
    return undefined;
  }
  return [name, code !== undefined ? `(${code})` : undefined].filter(Boolean).join(' ');
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
