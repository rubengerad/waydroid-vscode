import * as vscode from 'vscode';
import { disposeAll, type DisposableLike } from '../util/disposable';
import type { WaydroidController } from '../controller';
import { errorMessage } from '../util/logger';
import type { AppInfo } from '../waydroid/parsers';

export class AppItem extends vscode.TreeItem {
  constructor(readonly app: AppInfo) {
    super(app.name, vscode.TreeItemCollapsibleState.None);
    this.description = app.packageName;
    this.tooltip = `${app.name}\n${app.packageName}`;
    this.iconPath = new vscode.ThemeIcon('package');
    this.contextValue = 'waydroidApp';
    this.id = app.packageName;
  }
}

/**
 * Lists the launchable apps in the container. The list is loaded when the session
 * starts and on request, not on every poll, because `waydroid app list` is slow.
 */
export class AppsTreeProvider implements vscode.TreeDataProvider<AppItem>, vscode.Disposable {
  private readonly changeEmitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changeEmitter.event;
  private apps: AppInfo[] = [];
  private loading: Promise<void> | undefined;
  private wasRunning = false;
  private readonly disposables: DisposableLike[] = [this.changeEmitter];

  constructor(
    private readonly controller: WaydroidController,
    private readonly logger: vscode.LogOutputChannel,
  ) {
    this.disposables.push(
      controller.onDidChangeState(() => {
        const running = controller.isRunning;
        if (running && !this.wasRunning) {
          void this.reload();
        } else if (!running && this.apps.length > 0) {
          this.apps = [];
          this.changeEmitter.fire();
        }
        this.wasRunning = running;
      }),
    );
  }

  /** Reloads the list; concurrent callers share one load. */
  reload(): Promise<void> {
    this.loading ??= this.load().finally(() => {
      this.loading = undefined;
    });
    return this.loading;
  }

  getTreeItem(element: AppItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: AppItem): AppItem[] {
    return element ? [] : this.apps.map((app) => new AppItem(app));
  }

  dispose(): void {
    disposeAll(this.disposables);
  }

  private async load(): Promise<void> {
    if (!this.controller.isRunning) {
      this.apps = [];
      this.changeEmitter.fire();
      return;
    }
    await vscode.window.withProgress({ location: { viewId: 'waydroid.apps' } }, async () => {
      try {
        this.apps = await this.controller.waydroid.listApps();
        this.logger.debug(`Loaded ${this.apps.length} apps`);
      } catch (error) {
        this.logger.warn(`Could not list apps: ${errorMessage(error)}`);
        this.apps = [];
      }
      this.changeEmitter.fire();
    });
  }
}
