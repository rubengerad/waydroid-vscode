import { existsSync } from 'node:fs';
import { open } from 'node:fs/promises';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import { SetupError } from '../errors';
import type { ProcessRunner } from '../util/process';
import { resolveWaylandSocket } from './parsers';

/** Socket name used for the nested compositor when no display is configured. */
export const NESTED_DISPLAY = 'wayland-waydroid';
const SOCKET_WAIT_MS = 10_000;
const DEFAULT_SIZE = { width: 1280, height: 800 };

export type NestedCompositorMode = 'weston' | 'off';

export interface WaylandTarget {
  /** The WAYLAND_DISPLAY value to start the session with. */
  display: string;
  /** True when this call started a nested compositor. */
  startedNested: boolean;
}

export interface WaylandOptions {
  configuredDisplay: string;
  nestedCompositor: NestedCompositorMode;
  nestedSize: string;
  env: NodeJS.ProcessEnv;
  logPath: string;
}

/** Parses "1280x800"; anything malformed falls back to the default window size. */
export function parseWindowSize(value: string): { width: number; height: number } {
  const match = /^\s*(\d{3,5})\s*[xX×]\s*(\d{3,5})\s*$/.exec(value);
  return match ? { width: Number(match[1]), height: Number(match[2]) } : { ...DEFAULT_SIZE };
}

/** Arguments that run weston as a window on the current X11 display. */
export function westonArgs(socket: string, size: { width: number; height: number }): string[] {
  // "x11-backend.so" is accepted by every weston release; the bare "x11" alias is newer.
  return [
    '--backend=x11-backend.so',
    `--socket=${socket}`,
    `--width=${size.width}`,
    `--height=${size.height}`,
  ];
}

/**
 * Finds a Wayland display for the session. Uses an existing compositor when its socket
 * is there; otherwise, on an X11 desktop, starts weston nested in an X11 window, so
 * Waydroid works on X11 without manual setup.
 */
export async function ensureWaylandDisplay(
  options: WaylandOptions,
  runner: ProcessRunner,
  logger: vscode.LogOutputChannel,
): Promise<WaylandTarget> {
  const { env } = options;
  const wanted = options.configuredDisplay || env.WAYLAND_DISPLAY;
  const existing = resolveWaylandSocket(wanted, env.XDG_RUNTIME_DIR);
  if (existing.socketPath && existsSync(existing.socketPath)) {
    return { display: existing.display, startedNested: false };
  }

  const missing = `No Wayland compositor found at "${existing.socketPath ?? existing.display}". Waydroid needs Wayland.`;
  if (!env.DISPLAY) {
    throw new SetupError(missing, 'Log in to a Wayland session, or set "waydroid.session.waylandDisplay".');
  }
  if (options.nestedCompositor === 'off') {
    throw new SetupError(
      missing,
      'On X11, set "waydroid.session.nestedCompositor" to "weston", or start a nested compositor yourself and set "waydroid.session.waylandDisplay".',
    );
  }
  if (!env.XDG_RUNTIME_DIR) {
    throw new SetupError(
      missing,
      'XDG_RUNTIME_DIR is not set, so a nested compositor cannot create its socket.',
    );
  }

  // An absolute configured path can't be passed to weston's --socket, which takes a name.
  const socket =
    options.configuredDisplay && !options.configuredDisplay.startsWith('/')
      ? options.configuredDisplay
      : NESTED_DISPLAY;
  const socketPath = path.join(env.XDG_RUNTIME_DIR, socket);
  if (existsSync(socketPath)) {
    // Started earlier (e.g. before a VS Code reload) and still running.
    return { display: socket, startedNested: false };
  }

  const size = parseWindowSize(options.nestedSize);
  const logFile = await open(options.logPath, 'w');
  let failure: Error | undefined;
  let exitCode: number | null | undefined;
  try {
    const child = runner.spawn('weston', westonArgs(socket, size), {
      // Detached, like the session itself: Waydroid's display must outlive VS Code.
      detached: true,
      stdio: ['ignore', logFile.fd, logFile.fd],
      env: { ...env, WAYLAND_DISPLAY: undefined },
    });
    child.on('error', (error) => {
      failure = error;
    });
    child.on('exit', (code) => {
      exitCode = code;
    });
    child.unref();
  } finally {
    await logFile.close();
  }
  logger.info(
    `Started nested weston on X11 display ${env.DISPLAY} as "${socket}" (output in ${options.logPath})`,
  );

  const deadline = Date.now() + SOCKET_WAIT_MS;
  while (Date.now() < deadline) {
    if (failure) {
      const notFound = (failure as NodeJS.ErrnoException).code === 'ENOENT';
      throw new SetupError(
        notFound
          ? 'weston is not installed, and Waydroid needs a Wayland compositor on X11.'
          : `weston failed to start: ${failure.message}`,
        notFound ? 'Install it with "sudo apt install weston", then start the session again.' : undefined,
      );
    }
    if (exitCode !== undefined) {
      throw new SetupError(
        `weston exited (code ${exitCode}) before creating its socket.`,
        `See ${options.logPath} for its output.`,
      );
    }
    if (existsSync(socketPath)) {
      return { display: socket, startedNested: true };
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new SetupError(
    `weston did not create "${socketPath}" within 10 seconds.`,
    `See ${options.logPath} for its output.`,
  );
}
