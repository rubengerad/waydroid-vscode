import { existsSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { AdbClient } from './adb/adbClient';
import { readConfig } from './config';
import { errorMessage } from './util/logger';
import { resolveWaylandSocket } from './waydroid/parsers';
import type { WaydroidClient } from './waydroid/waydroidClient';

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
  /** How to fix a failed check. */
  fix?: string;
  /** Some checks only matter for some features. */
  optional?: boolean;
}

/** Runs the setup checks and shows the results in a quick pick. */
export async function checkSetup(
  waydroid: WaydroidClient,
  adb: AdbClient,
  logger: vscode.LogOutputChannel,
): Promise<void> {
  const results = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'Waydroid: Checking setup…' },
    () => runChecks(waydroid, adb),
  );

  logger.info('Setup check results:');
  for (const result of results) {
    logger.info(
      `  ${result.ok ? 'OK  ' : 'FAIL'} ${result.name}: ${result.detail}${result.fix ? ` (fix: ${result.fix})` : ''}`,
    );
  }

  const failed = results.filter((result) => !result.ok && !result.optional).length;
  await vscode.window.showQuickPick(
    results.map((result) => ({
      label: `${result.ok ? '$(pass-filled)' : result.optional ? '$(warning)' : '$(error)'} ${result.name}`,
      description: result.detail,
      detail: result.ok ? undefined : result.fix,
    })),
    {
      title:
        failed === 0
          ? 'Waydroid setup looks good'
          : `Waydroid setup: ${failed} problem${failed === 1 ? '' : 's'} found`,
      placeHolder: 'Details are also in "Waydroid: Show Extension Log"',
      matchOnDescription: true,
      matchOnDetail: true,
    },
  );
}

async function runChecks(waydroid: WaydroidClient, adb: AdbClient): Promise<CheckResult[]> {
  const config = readConfig();
  const results: CheckResult[] = [];

  if (process.platform !== 'linux') {
    return [
      {
        name: 'Linux',
        ok: false,
        detail: `This is ${process.platform}.`,
        fix: 'Waydroid only runs on Linux. With Remote - SSH or WSL, install this extension on the Linux side.',
      },
    ];
  }

  try {
    results.push({ name: 'Waydroid installed', ok: true, detail: `version ${await waydroid.version()}` });
  } catch (error) {
    results.push({
      name: 'Waydroid installed',
      ok: false,
      detail: errorMessage(error),
      fix: 'Install Waydroid (https://docs.waydro.id) or set "waydroid.waydroidPath".',
    });
  }

  const status = await waydroid.getStatus();
  results.push(
    status.kind === 'unavailable'
      ? { name: 'Container service', ok: false, detail: status.reason, fix: status.hint }
      : { name: 'Container service', ok: true, detail: `reachable; session ${status.kind}` },
  );

  const display = config.waylandDisplay || process.env.WAYLAND_DISPLAY;
  const wayland = resolveWaylandSocket(display, process.env.XDG_RUNTIME_DIR);
  const socketExists = wayland.socketPath !== undefined && existsSync(wayland.socketPath);
  if (socketExists) {
    results.push({ name: 'Wayland compositor', ok: true, detail: `found ${wayland.socketPath}` });
  } else if (process.env.DISPLAY && config.nestedCompositor === 'weston') {
    // X11: the session start launches weston nested, so only weston itself is needed.
    const weston = findOnPath('weston');
    results.push({
      name: 'Wayland compositor',
      ok: weston !== undefined,
      detail: weston
        ? `X11 session; weston (${weston}) will be started in a window when the session starts`
        : 'X11 session and weston is not installed',
      fix: 'Install weston ("sudo apt install weston"); the extension starts it nested on X11.',
    });
  } else {
    results.push({
      name: 'Wayland compositor',
      ok: false,
      detail: `no socket at ${wayland.socketPath ?? wayland.display} (session type: ${process.env.XDG_SESSION_TYPE ?? 'unknown'})`,
      fix: 'Waydroid needs Wayland. On X11, set "waydroid.session.nestedCompositor" to "weston" and install weston.',
    });
  }

  try {
    results.push({ name: 'adb installed', ok: true, detail: await adb.version() });
  } catch (error) {
    results.push({
      name: 'adb installed',
      ok: false,
      detail: errorMessage(error),
      fix: 'Install Android platform-tools (for example "sudo apt install adb") or set "waydroid.adbPath".',
    });
  }

  if (status.kind === 'running' || status.kind === 'frozen') {
    const ip = status.session.ipAddress ?? (await waydroid.getIpAddress());
    if (!ip) {
      results.push({
        name: 'adb connection',
        ok: false,
        detail: 'the container has no IP address yet',
        optional: true,
      });
    } else {
      const serial = `${ip}:${config.adbPort}`;
      const adbState = await adb.getState(serial);
      results.push({
        name: 'adb connection',
        ok: adbState === 'device',
        detail: `${serial} is ${adbState}`,
        fix:
          adbState === 'unauthorized'
            ? 'Accept the "Allow USB debugging" prompt inside Waydroid.'
            : 'Run "Waydroid: Connect adb".',
        optional: true,
      });
    }
  }

  return results;
}

/** Absolute path of `program` on PATH, or undefined when it is not installed. */
function findOnPath(program: string): string | undefined {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const candidate = path.join(dir, program);
    if (dir && existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}
