/**
 * Parsers for the text that `waydroid` and `busctl` print. They are pure functions so
 * they can be unit-tested against captured output.
 */

/** Container states reported by `lxc-info`, as passed through Waydroid's D-Bus API. */
export type ContainerState = 'RUNNING' | 'FROZEN' | 'STOPPED' | (string & {});

export interface SessionInfo {
  containerState: ContainerState;
  userName?: string;
  userId?: string;
  waylandDisplay?: string;
  ipAddress?: string;
}

export interface AppInfo {
  name: string;
  packageName: string;
  categories: string[];
}

/**
 * Parses `busctl --json=short call … GetSession`, whose reply is an `a{ss}` dictionary:
 * `{"type":"a{ss}","data":[{"state":"RUNNING",…}]}`.
 *
 * Returns `undefined` when no session is tracked (an empty dictionary).
 */
export function parseBusctlSession(json: string): SessionInfo | undefined {
  const reply = JSON.parse(json) as { type?: unknown; data?: unknown };
  if (reply.type !== 'a{ss}' || !Array.isArray(reply.data)) {
    throw new Error(`Unexpected GetSession reply: ${json.slice(0, 200)}`);
  }
  const dict = reply.data[0] as Record<string, unknown> | undefined;
  if (!dict || Object.keys(dict).length === 0) {
    return undefined;
  }
  const field = (key: string): string | undefined => {
    const value = dict[key];
    return typeof value === 'string' && value !== '' && value !== 'None' ? value : undefined;
  };
  return {
    containerState: field('state') ?? 'STOPPED',
    userName: field('user_name'),
    userId: field('user_id'),
    waylandDisplay: field('wayland_display'),
  };
}

/**
 * Parses `waydroid status`, used when `busctl` is unavailable. Example:
 *
 * ```
 * Session:	RUNNING
 * Container:	FROZEN
 * IP address:	192.168.240.112
 * ```
 */
export function parseStatusText(text: string): SessionInfo | undefined {
  const fields = new Map<string, string>();
  for (const line of text.split('\n')) {
    const match = /^([^:]+):\s*(.*)$/.exec(line.trim());
    if (match?.[1] && match[2] !== undefined) {
      fields.set(match[1].trim().toLowerCase(), match[2].trim());
    }
  }
  if (fields.get('session') !== 'RUNNING') {
    return undefined;
  }
  const ip = fields.get('ip address');
  const user = /^(.*)\((\d+)\)$/.exec(fields.get('session user') ?? '');
  return {
    containerState: fields.get('container') ?? 'RUNNING',
    ipAddress: ip && ip !== 'UNKNOWN' ? ip : undefined,
    userName: user?.[1],
    userId: user?.[2],
    waylandDisplay: fields.get('wayland display'),
  };
}

/**
 * Parses `waydroid app list`, which prints one block per launchable app:
 *
 * ```
 * Name: Settings
 * packageName: com.android.settings
 * categories:
 * 	android.intent.category.LAUNCHER
 * ```
 */
export function parseAppList(text: string): AppInfo[] {
  const apps: AppInfo[] = [];
  let current: { name?: string; packageName?: string; categories: string[] } | undefined;

  const flush = (): void => {
    if (current?.packageName) {
      apps.push({
        name: current.name ?? current.packageName,
        packageName: current.packageName,
        categories: current.categories,
      });
    }
  };

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trimEnd();
    if (line.startsWith('Name: ')) {
      flush();
      current = { name: line.slice('Name: '.length).trim(), categories: [] };
    } else if (line.startsWith('packageName: ') && current) {
      current.packageName = line.slice('packageName: '.length).trim();
    } else if (/^\s+\S/.test(rawLine) && current) {
      current.categories.push(line.trim());
    }
  }
  flush();
  return apps.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Returns the container's IPv4 address from Waydroid's dnsmasq lease file. A lease line
 * reads `<expiry> <mac> <ip> <hostname> <client-id>`.
 */
export function parseLeaseFile(text: string): string | undefined {
  for (const line of text.split('\n')) {
    const ip = line.trim().split(/\s+/)[2];
    if (ip && /^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) {
      return ip;
    }
  }
  return undefined;
}

/**
 * Works out which Wayland socket a session would use, the same way Waydroid does:
 * an absolute display is the socket itself, otherwise it lives in XDG_RUNTIME_DIR, and
 * Waydroid falls back to `wayland-0` when nothing is set.
 */
export function resolveWaylandSocket(
  display: string | undefined,
  runtimeDir: string | undefined,
): { display: string; socketPath: string | undefined } {
  const effective = display && display !== 'None' ? display : 'wayland-0';
  if (effective.startsWith('/')) {
    return { display: effective, socketPath: effective };
  }
  return {
    display: effective,
    socketPath: runtimeDir ? `${runtimeDir.replace(/\/+$/, '')}/${effective}` : undefined,
  };
}

/** Finds the Gradle `applicationId` in a build.gradle or build.gradle.kts file. */
export function findApplicationId(gradleText: string): string | undefined {
  const match = /^\s*applicationId\s*(?:=\s*)?["']([A-Za-z][\w]*(?:\.[A-Za-z][\w]*)+)["']/m.exec(gradleText);
  return match?.[1];
}
