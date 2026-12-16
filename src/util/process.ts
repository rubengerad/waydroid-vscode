import { execFile, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import type { Logger } from './logger';

const DEFAULT_TIMEOUT_MS = 30_000;
/** Screenshots and long app lists can be several megabytes. */
const MAX_BUFFER_BYTES = 64 * 1024 * 1024;

export interface RunOptions {
  /** Kill the process after this many milliseconds. Defaults to 30 seconds. */
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

export interface RunResult {
  stdout: string;
  stderr: string;
}

/** Thrown when the program itself cannot be found, so callers can point at the setting. */
export class CommandNotFoundError extends Error {
  constructor(readonly program: string) {
    super(`"${program}" was not found. Install it, or set its path in the Waydroid settings.`);
    this.name = 'CommandNotFoundError';
  }
}

/** Thrown when a program runs but exits with an error or times out. */
export class CommandFailedError extends Error {
  constructor(
    readonly commandLine: string,
    readonly exitCode: number | null,
    readonly stdout: string,
    readonly stderr: string,
    readonly timedOut: boolean,
    options?: { cause?: unknown },
  ) {
    const detail = timedOut
      ? 'timed out'
      : firstMeaningfulLine(stderr) || firstMeaningfulLine(stdout) || `exit code ${exitCode ?? '?'}`;
    super(`${commandLine}: ${detail}`, options);
    this.name = 'CommandFailedError';
  }
}

/**
 * Runs external programs without a shell, so arguments never need host-side quoting,
 * and logs every call at trace level for troubleshooting.
 */
export class ProcessRunner {
  constructor(private readonly logger: Logger) {}

  /** Runs a program and returns its output as UTF-8 text. */
  async run(program: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
    const { stdout, stderr } = await this.exec(program, args, options);
    return { stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8') };
  }

  /** Runs a program and returns its raw standard output, e.g. a PNG screenshot. */
  async runBinary(program: string, args: readonly string[], options: RunOptions = {}): Promise<Buffer> {
    const { stdout } = await this.exec(program, args, options);
    return stdout;
  }

  /** Starts a long-running program; the caller owns its lifetime. */
  spawn(program: string, args: readonly string[], options: SpawnOptions = {}): ChildProcess {
    this.logger.debug(`spawn: ${formatCommandLine(program, args)}`);
    return spawn(program, args, options);
  }

  private exec(
    program: string,
    args: readonly string[],
    options: RunOptions,
  ): Promise<{ stdout: Buffer; stderr: Buffer }> {
    const commandLine = formatCommandLine(program, args);
    const started = Date.now();
    this.logger.trace(`exec: ${commandLine}`);

    return new Promise((resolve, reject) => {
      execFile(
        program,
        args,
        {
          encoding: 'buffer',
          timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          maxBuffer: MAX_BUFFER_BYTES,
          env: options.env,
        },
        (error, stdout, stderr) => {
          const elapsed = Date.now() - started;
          if (!error) {
            this.logger.trace(`exec ok in ${elapsed} ms: ${commandLine}`);
            resolve({ stdout, stderr });
            return;
          }

          const failure = error as NodeJS.ErrnoException & { killed?: boolean };
          // execFile reports a missing program as the string code ENOENT and a failed
          // program as a numeric exit code.
          if (failure.code === 'ENOENT') {
            reject(new CommandNotFoundError(program));
            return;
          }
          const exitCode = typeof failure.code === 'number' ? failure.code : null;
          const wrapped = new CommandFailedError(
            commandLine,
            exitCode,
            stdout.toString('utf8'),
            stderr.toString('utf8'),
            failure.killed === true,
            { cause: error },
          );
          this.logger.debug(`exec failed in ${elapsed} ms: ${wrapped.message}`);
          reject(wrapped);
        },
      );
    });
  }
}

/** Formats a command for logs and error messages, quoting arguments that contain spaces. */
export function formatCommandLine(program: string, args: readonly string[]): string {
  return [program, ...args].map((part) => (/\s/.test(part) ? JSON.stringify(part) : part)).join(' ');
}

function firstMeaningfulLine(text: string): string {
  return (
    text
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ''
  );
}
