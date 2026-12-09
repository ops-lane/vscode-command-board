import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { errorMessage, log } from './log';
import { commandFingerprint, quoteForShell, ShellKind, shellKind } from './safety';
import { ButtonRef } from './store';

/** Variables whose value can come from file contents or file names, so they're always quoted. */
const ALWAYS_QUOTE = new Set(['selectedText']);

/**
 * Replaces ${...} variables. With a shell kind, values are quoted when they
 * contain characters the shell would interpret, so a file name or selection
 * can't add commands of its own. Without one (for cwd), values stay raw.
 */
export function resolveVariables(value: string, folder: vscode.WorkspaceFolder | undefined, shell?: ShellKind): string {
  const editor = vscode.window.activeTextEditor;
  const file = editor?.document.uri.scheme === 'file' ? editor.document.uri.fsPath : undefined;
  const folderPath = folder?.uri.fsPath;
  const vars: Record<string, string | undefined> = {
    workspaceFolder: folderPath,
    workspaceFolderBasename: folder?.name,
    file,
    fileBasename: file && path.basename(file),
    fileBasenameNoExtension: file && path.parse(file).name,
    fileExtname: file && path.extname(file),
    fileDirname: file && path.dirname(file),
    relativeFile: file && folderPath ? path.relative(folderPath, file) : file,
    lineNumber: editor ? String(editor.selection.active.line + 1) : undefined,
    selectedText: editor?.document.getText(editor.selection),
    userHome: os.homedir(),
    pathSeparator: path.sep,
  };
  return value.replace(/\$\{([^}]+)\}/g, (match, name: string) => {
    const v = name.startsWith('env:') ? process.env[name.slice(4)] ?? '' : vars[name];
    if (v === undefined) return match;
    return shell ? quoteForShell(v, shell, ALWAYS_QUOTE.has(name)) : v;
  });
}

const APPROVED_KEY = 'commandBoard.approvedCommands';
const MAX_APPROVED = 500;

export class Runner implements vscode.Disposable {
  private shared = new Map<string, vscode.Terminal>();
  private sub = vscode.window.onDidCloseTerminal(t => {
    for (const [k, v] of this.shared) if (v === t) this.shared.delete(k);
  });

  constructor(private readonly state: vscode.Memento) {}

  async run(ref: ButtonRef): Promise<void> {
    const { source, item } = ref;
    const button = item.button;
    const from = source.kind === 'user' ? 'personal' : vscode.workspace.asRelativePath(source.uri!);

    if (source.kind === 'repo' && !vscode.workspace.isTrusted) {
      log.info(`Not running "${button.label}" (${from}): workspace isn't trusted`);
      const choice = await vscode.window.showWarningMessage(
        `"${button.label}" comes from the repository. Trust this workspace to run its buttons.`,
        'Manage Workspace Trust',
      );
      if (choice) await vscode.commands.executeCommand('workbench.trust.manage');
      return;
    }

    const folder = source.folder ?? vscode.workspace.workspaceFolders?.[0];
    const command = resolveVariables(button.command, folder, shellKind(vscode.env.shell));

    // A repository button whose command is new or changed (for example after a git pull) is shown first.
    const fingerprint = source.kind === 'repo'
      ? commandFingerprint(source.id, button.command, typeof button.cwd === 'string' ? button.cwd : undefined)
      : undefined;
    const askNew = !!fingerprint
      && vscode.workspace.getConfiguration('commandBoard').get<boolean>('confirmNewCommands', true)
      && !this.approved().includes(fingerprint);

    if (askNew) {
      const ok = await vscode.window.showWarningMessage(
        `"${button.label}" is new or has changed since you last ran it.`,
        { modal: true, detail: `${command}\n\nFrom ${from}. Only run commands you trust.` },
        'Run',
      );
      if (ok !== 'Run') {
        log.info(`Cancelled "${button.label}" (${from}): new or changed command not approved`);
        return;
      }
    } else if (button.confirm) {
      const ok = await vscode.window.showWarningMessage(`Run "${button.label}"?`, { modal: true, detail: command }, 'Run');
      if (ok !== 'Run') {
        log.info(`Cancelled "${button.label}" (${from})`);
        return;
      }
    }

    let cwd: string | undefined = folder?.uri.fsPath;
    if (typeof button.cwd === 'string' && button.cwd) {
      const c = resolveVariables(button.cwd, folder);
      cwd = path.isAbsolute(c) || !folder ? c : path.join(folder.uri.fsPath, c);
    }
    if (cwd && !(await isDirectory(cwd))) {
      throw new Error(`The working folder of "${button.label}" doesn't exist: ${cwd}`);
    }

    let terminal: vscode.Terminal;
    if (button.newTerminal) {
      terminal = vscode.window.createTerminal({ name: `Command Board: ${button.label}`, cwd });
    } else {
      const key = cwd ?? '';
      const existing = this.shared.get(key);
      if (existing && existing.exitStatus === undefined) {
        terminal = existing;
      } else {
        const multi = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
        terminal = vscode.window.createTerminal({ name: multi && folder ? `Command Board (${folder.name})` : 'Command Board', cwd });
        this.shared.set(key, terminal);
      }
    }

    if (fingerprint && askNew) await this.approve(fingerprint);
    log.info(`Run "${button.label}" (${from})`);
    // Commands can hold tokens or passwords, so the full command is only logged at debug level.
    log.debug(`  command: ${command}`);
    log.debug(`  cwd: ${cwd ?? '(default)'}`);
    terminal.show(true);
    terminal.sendText(command, true);
  }

  private approved(): string[] {
    const v = this.state.get<unknown>(APPROVED_KEY);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  }

  private async approve(fingerprint: string): Promise<void> {
    const list = [...this.approved().filter(f => f !== fingerprint), fingerprint].slice(-MAX_APPROVED);
    try {
      await this.state.update(APPROVED_KEY, list);
    } catch (err) {
      log.warn(`Couldn't remember the approved command: ${errorMessage(err)}`);
    }
  }

  dispose(): void {
    this.sub.dispose();
  }
}

async function isDirectory(fsPath: string): Promise<boolean> {
  try {
    const stat = await vscode.workspace.fs.stat(vscode.Uri.file(fsPath));
    return (stat.type & vscode.FileType.Directory) !== 0;
  } catch {
    return false;
  }
}
