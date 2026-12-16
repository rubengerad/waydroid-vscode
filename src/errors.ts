/** The session is not running, so the action needs it started first. */
export class SessionNotRunningError extends Error {
  constructor(message = 'The Waydroid session is not running.') {
    super(message);
    this.name = 'SessionNotRunningError';
  }
}

/** Something is missing or misconfigured on the host; `hint` says how to fix it. */
export class SetupError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
  ) {
    super(hint ? `${message} ${hint}` : message);
    this.name = 'SetupError';
  }
}

/** The user dismissed a prompt; this is not an error and is not reported. */
export class CancelledError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'CancelledError';
  }
}
