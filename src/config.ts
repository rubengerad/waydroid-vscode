import * as vscode from 'vscode';
import { LOG_LEVELS, type LogLevel } from './adb/logcatParser';
import type { NestedCompositorMode } from './waydroid/nestedCompositor';

export const CONFIG_SECTION = 'waydroid';

export interface ExtensionConfig {
  waydroidPath: string;
  adbPath: string;
  adbPort: number;
  autoConnectAdb: boolean;
  pollIntervalMs: number;
  showStatusBar: boolean;
  waylandDisplay: string;
  nestedCompositor: NestedCompositorMode;
  nestedSize: string;
  logcatMinLevel: LogLevel;
  screenshotFolder: string;
}

/** Reads the settings fresh each time, so changes apply without a reload. */
export function readConfig(): ExtensionConfig {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const level = config.get<string>('logcat.minLevel', 'V');
  return {
    waydroidPath: nonEmpty(config.get<string>('waydroidPath'), 'waydroid'),
    adbPath: nonEmpty(config.get<string>('adbPath'), 'adb'),
    adbPort: config.get<number>('adbPort', 5555),
    autoConnectAdb: config.get<boolean>('autoConnectAdb', true),
    pollIntervalMs: Math.max(1000, config.get<number>('pollInterval', 3000)),
    showStatusBar: config.get<boolean>('statusBar.enabled', true),
    waylandDisplay: config.get<string>('session.waylandDisplay', '').trim(),
    nestedCompositor: config.get<string>('session.nestedCompositor', 'weston') === 'off' ? 'off' : 'weston',
    nestedSize: config.get<string>('session.nestedWindowSize', '1280x800'),
    logcatMinLevel: (LOG_LEVELS as readonly string[]).includes(level) ? (level as LogLevel) : 'V',
    screenshotFolder: config.get<string>('screenshot.folder', '').trim(),
  };
}

function nonEmpty(value: string | undefined, fallback: string): string {
  return value && value.trim() !== '' ? value.trim() : fallback;
}
