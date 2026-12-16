/** Logcat priority letters, lowest first. `A` (assert) is the highest. */
export const LOG_LEVELS = ['V', 'D', 'I', 'W', 'E', 'F', 'A'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface LogcatEntry {
  date: string;
  time: string;
  pid: number;
  tid: number;
  level: LogLevel;
  tag: string;
  message: string;
}

// `logcat -v threadtime`: "12-16 10:42:01.123  1234  1250 I ActivityManager: Start proc"
const THREADTIME_LINE =
  /^(\d\d-\d\d)\s+(\d\d:\d\d:\d\d\.\d+)\s+(\d+)\s+(\d+)\s+([VDIWEFA])\s+(.*?)\s*: (.*)$/;

/** Parses one `threadtime` line; returns `undefined` for separators and other noise. */
export function parseLogcatLine(line: string): LogcatEntry | undefined {
  const match = THREADTIME_LINE.exec(line);
  if (!match) {
    return undefined;
  }
  const [, date, time, pid, tid, level, tag, message] = match;
  return {
    date: date ?? '',
    time: time ?? '',
    pid: Number(pid),
    tid: Number(tid),
    level: (level ?? 'V') as LogLevel,
    tag: tag ?? '',
    message: message ?? '',
  };
}

/** True when `level` is at or above `minimum`. */
export function isAtLeast(level: LogLevel, minimum: LogLevel): boolean {
  return LOG_LEVELS.indexOf(level) >= LOG_LEVELS.indexOf(minimum);
}

/** Parses `pidof` output ("1234 5678") into process ids. */
export function parsePidList(text: string): number[] {
  return text
    .trim()
    .split(/\s+/)
    .filter((part) => /^\d+$/.test(part))
    .map(Number);
}
