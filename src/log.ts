import * as vscode from 'vscode';

/**
 * The "Command Board" output channel. VS Code applies the user's log level
 * (Command Palette: "Developer: Set Log Level…"), so debug lines only show up
 * when someone asks for them.
 */
export const log = vscode.window.createOutputChannel('Command Board', { log: true });

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Logs the error with its stack and shows it to the user with a "Show Log" button. */
export function reportError(context: string, err: unknown): void {
  log.error(`${context}: ${errorMessage(err)}`);
  if (err instanceof Error && err.stack) log.debug(err.stack);
  void vscode.window.showErrorMessage(errorMessage(err), 'Show Log').then(choice => {
    if (choice) log.show(true);
  });
}
