import * as vscode from 'vscode';
import { CancelledError, SessionNotRunningError, SetupError } from '../errors';
import { errorMessage } from '../util/logger';
import { CommandNotFoundError } from '../util/process';

/**
 * Registers a command with consistent error handling: failures are logged and shown
 * with a button that fixes the usual cause, instead of being lost in a rejected promise.
 */
export function registerCommand(
  logger: vscode.LogOutputChannel,
  id: string,
  handler: (...args: never[]) => unknown,
): vscode.Disposable {
  return vscode.commands.registerCommand(id, async (...args: unknown[]) => {
    try {
      await (handler as (...a: unknown[]) => unknown)(...args);
    } catch (error) {
      await reportError(logger, id, error);
    }
  });
}

export async function reportError(
  logger: vscode.LogOutputChannel,
  context: string,
  error: unknown,
): Promise<void> {
  if (error instanceof CancelledError) {
    return;
  }
  const message = errorMessage(error);
  logger.error(`${context} failed: ${message}`);
  if (error instanceof Error && error.stack) {
    logger.debug(error.stack);
  }

  if (error instanceof SessionNotRunningError) {
    const choice = await vscode.window.showWarningMessage(message, 'Start Session');
    if (choice === 'Start Session') {
      await vscode.commands.executeCommand('waydroid.startSession');
    }
    return;
  }
  if (error instanceof SetupError || error instanceof CommandNotFoundError) {
    const choice = await vscode.window.showErrorMessage(message, 'Check Setup', 'Open Settings');
    if (choice === 'Check Setup') {
      await vscode.commands.executeCommand('waydroid.checkSetup');
    } else if (choice === 'Open Settings') {
      await vscode.commands.executeCommand('workbench.action.openSettings', 'waydroid');
    }
    return;
  }
  const choice = await vscode.window.showErrorMessage(message, 'Show Log');
  if (choice === 'Show Log') {
    logger.show();
  }
}
