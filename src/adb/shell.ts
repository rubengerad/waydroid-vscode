/**
 * Helpers for building commands that run in Android's shell.
 *
 * `adb shell a b c` joins its arguments with spaces and hands the result to the device's
 * `sh`, so every argument has to be quoted for that shell, even though the host side
 * runs adb without a shell.
 */

const SAFE_ARGUMENT = /^[A-Za-z0-9_@%+=:,./-]+$/;

/** Quotes one argument for a POSIX shell. */
export function quoteShellArgument(argument: string): string {
  if (argument === '') {
    return "''";
  }
  if (SAFE_ARGUMENT.test(argument)) {
    return argument;
  }
  return `'${argument.replace(/'/g, `'\\''`)}'`;
}

/** Joins arguments into one command line for the device shell. */
export function buildShellCommand(args: readonly string[]): string {
  return args.map(quoteShellArgument).join(' ');
}

/**
 * Encodes text for `input text`, which treats `%s` as a space and cannot type a literal
 * space. Throws for characters it cannot type at all.
 */
export function encodeInputText(text: string): string {
  if (!/^[\x20-\x7e]*$/.test(text)) {
    throw new Error('Only printable ASCII text can be typed with "input text".');
  }
  return text.replace(/ /g, '%s');
}

/** Checks that a string looks like an Android package name before it reaches a command. */
export function isValidPackageName(name: string): boolean {
  return /^[A-Za-z][\w]*(\.[A-Za-z][\w]*)+$/.test(name);
}
