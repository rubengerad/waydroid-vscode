import * as path from 'node:path';
import type { WaydroidController } from '../controller';
import type { Logger } from '../util/logger';
import { readApkInfo } from './apkInfo';
import type { ApkManifest } from './manifest';

export interface InstalledApp {
  versionName?: string;
  versionCode?: number;
}

/** APK operations shared by the APK editor and the Explorer commands. */
export class ApkActions {
  constructor(
    private readonly controller: WaydroidController,
    private readonly logger: Logger,
  ) {}

  readInfo(apkPath: string): Promise<ApkManifest> {
    return readApkInfo(apkPath);
  }

  /**
   * Installs the APK and optionally launches it. Checks the Android version first,
   * because adb's own error for that (INSTALL_FAILED_OLDER_SDK) is hard to read.
   */
  async install(
    apkPath: string,
    info: ApkManifest,
    options: { launch: boolean; report?: (message: string) => void },
  ): Promise<void> {
    const report = options.report ?? (() => undefined);
    report('Connecting to Waydroid…');
    const serial = await this.controller.ensureDevice();

    const deviceSdk = Number(
      (await this.controller.adb.shell(serial, ['getprop', 'ro.build.version.sdk'])).trim(),
    );
    if (info.minSdk !== undefined && deviceSdk > 0 && info.minSdk > deviceSdk) {
      throw new Error(
        `${info.packageName} needs Android API ${info.minSdk}, but Waydroid runs API ${deviceSdk}.`,
      );
    }

    report(`Installing ${path.basename(apkPath)}…`);
    await this.controller.adb.install(serial, apkPath);
    this.logger.info(`Installed ${apkPath} (${info.packageName})`);

    if (options.launch) {
      report(`Launching ${info.packageName}…`);
      await this.launch(info.packageName);
    }
  }

  async launch(packageName: string): Promise<void> {
    await this.controller.ensureDevice();
    await this.controller.waydroid.launchApp(packageName);
  }

  async uninstall(packageName: string): Promise<void> {
    await this.controller.adb.uninstall(await this.controller.ensureDevice(), packageName);
  }

  /** Returns the installed version, or `undefined` when the app is not installed. */
  async getInstalled(packageName: string): Promise<InstalledApp | undefined> {
    const serial = await this.controller.ensureDevice();
    const installedPath = await this.controller.adb
      .shell(serial, ['pm', 'path', packageName], 10_000)
      .catch(() => '');
    if (!installedPath.includes('package:')) {
      return undefined;
    }
    const dump = await this.controller.adb.shell(serial, ['dumpsys', 'package', packageName], 15_000);
    const versionCode = /versionCode=(\d+)/.exec(dump)?.[1];
    return {
      versionName: /versionName=(\S+)/.exec(dump)?.[1],
      versionCode: versionCode ? Number(versionCode) : undefined,
    };
  }
}
