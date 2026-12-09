/*
 * Small safety helpers without a vscode import, so they can be tested with plain Node.
 */
import { createHash } from 'crypto';

export const DEFAULT_CONFIG_FILE = '.vscode/command-board.json';

/**
 * Turns the configFile setting into path segments inside the workspace folder.
 * Absolute paths and ".." are refused, so a repository can't point the extension
 * at files outside its own folder.
 */
export function configFileSegments(setting: string | undefined): { segments: string[]; problem?: string } {
  const fallback = DEFAULT_CONFIG_FILE.split('/');
  const value = (setting ?? '').trim();
  if (!value) return { segments: fallback };
  const segments = value.split(/[\\/]+/).filter(s => s !== '' && s !== '.');
  const absolute = /^([\\/]|[A-Za-z]:)/.test(value) || value.startsWith('~');
  if (absolute || segments.length === 0 || segments.some(s => s === '..')) {
    return {
      segments: fallback,
      problem: `The setting commandBoard.configFile ("${value}") must be a path inside the workspace folder. Using ${DEFAULT_CONFIG_FILE} instead.`,
    };
  }
  return { segments };
}

/** True if `child` is `parent` or inside it (both as URI paths with forward slashes). */
export function isInside(parent: string, child: string): boolean {
  const p = parent.endsWith('/') ? parent : parent + '/';
  return child === parent || child.startsWith(p);
}

export type ShellKind = 'posix' | 'powershell' | 'cmd';

export function shellKind(shellPath: string | undefined): ShellKind {
  const name = (shellPath ?? '').split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (name.includes('pwsh') || name.includes('powershell')) return 'powershell';
  if (name === 'cmd' || name === 'cmd.exe') return 'cmd';
  return 'posix';
}

const SAFE: Record<ShellKind, RegExp> = {
  posix: /^[A-Za-z0-9_\-.\/:@%+=,~ ]*$/,
  powershell: /^[A-Za-z0-9_\-.\/\\:%+=,~ ]*$/,
  cmd: /^[A-Za-z0-9_\-.\/\\:+=,~ ]*$/,
};

/**
 * Quotes a value for the given shell when it contains characters the shell
 * would interpret (; | & $ ` quotes, brackets, newlines …). Plain paths and
 * words are left as they are, so existing commands keep working.
 */
export function quoteForShell(value: string, kind: ShellKind, force = false): string {
  if (!force && SAFE[kind].test(value)) return value;
  switch (kind) {
    case 'powershell':
      return `'${value.replace(/'/g, "''")}'`;
    case 'cmd':
      return `"${value.replace(/[\r\n]+/g, ' ').replace(/"/g, '""')}"`; // best effort: cmd.exe still expands %VAR%
    default:
      return `'${value.replace(/'/g, `'\\''`)}'`;
  }
}

/** Identifies a repository button's command, to notice when it is new or has changed. */
export function commandFingerprint(scope: string, command: string, cwd: string | undefined): string {
  return createHash('sha256').update(`${scope}\u0000${command}\u0000${cwd ?? ''}`).digest('hex');
}

/** Runs async jobs one after another, so two edits never read the same old text. */
export class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(job: () => Promise<T>): Promise<T> {
    const result = this.tail.then(job, job);
    this.tail = result.catch(() => undefined);
    return result;
  }
}
