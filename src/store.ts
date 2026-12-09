import * as vscode from 'vscode';
import { ActionButton, EMPTY_FILE, Editor, IndexedButton, parseConfig, parseObject, ParsedConfig } from './config';
import { errorMessage, log } from './log';
import { configFileSegments, isInside, SerialQueue } from './safety';

export interface Source {
  /** Stable id: "repo:<folder uri>" or "user". */
  id: string;
  kind: 'repo' | 'user';
  label: string;
  folder?: vscode.WorkspaceFolder;
  uri?: vscode.Uri;
  exists: boolean;
  config: ParsedConfig;
}

export interface ButtonRef {
  source: Source;
  item: IndexedButton;
}

const SECTION = 'commandBoard';

/** The board file of a folder. Paths outside the folder are refused (see configFileSegments). */
export function configFileFor(folder: vscode.WorkspaceFolder): { uri: vscode.Uri; problem?: string } {
  const setting = vscode.workspace.getConfiguration(SECTION, folder.uri).get<string>('configFile');
  let { segments, problem } = configFileSegments(setting);
  let uri = vscode.Uri.joinPath(folder.uri, ...segments);
  if (!isInside(folder.uri.path, uri.path)) {
    problem = `The setting commandBoard.configFile points outside the workspace folder. Using the default instead.`;
    uri = vscode.Uri.joinPath(folder.uri, ...configFileSegments(undefined).segments);
  }
  return { uri, problem };
}

function isNotFound(err: unknown): boolean {
  return err instanceof vscode.FileSystemError && err.code === 'FileNotFound';
}

/** true / false, or throws when the file can't be checked (no permission, disk error …). */
async function fileExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch (err) {
    if (isNotFound(err)) return false;
    throw new Error(`Couldn't check ${vscode.workspace.asRelativePath(uri)}: ${errorMessage(err)}`);
  }
}

export class Store implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  sources: Source[] = [];
  private watchers: vscode.Disposable[] = [];
  private disposables: vscode.Disposable[] = [];
  private reloadTimer: NodeJS.Timeout | undefined;
  private readonly writes = new SerialQueue();
  private reported = new Set<string>();

  constructor() {
    this.disposables.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => { this.watch(); this.scheduleReload(); }),
      vscode.workspace.onDidChangeConfiguration(e => {
        if (e.affectsConfiguration(`${SECTION}.configFile`)) this.watch();
        if (e.affectsConfiguration(SECTION)) this.scheduleReload();
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => {
        log.info('Workspace trusted');
        this.watch();
        this.scheduleReload();
      }),
    );
    this.watch();
  }

  private watch(): void {
    this.watchers.forEach(w => w.dispose());
    this.watchers = [];
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const { uri } = configFileFor(folder);
      const relInFolder = uri.path.slice(folder.uri.path.length + 1);
      const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, relInFolder));
      w.onDidChange(() => this.scheduleReload());
      w.onDidCreate(() => this.scheduleReload());
      w.onDidDelete(() => this.scheduleReload());
      this.watchers.push(w);
    }
  }

  scheduleReload(): void {
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => {
      this.reload().catch(err => log.error(`Reloading the board failed: ${errorMessage(err)}`));
    }, 150);
  }

  async reload(): Promise<void> {
    const sources: Source[] = [];
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      sources.push(await this.loadFolder(folder));
    }
    sources.push(this.loadUser());
    this.sources = sources;
    this.changed.fire();
  }

  private async loadFolder(folder: vscode.WorkspaceFolder): Promise<Source> {
    const { uri, problem } = configFileFor(folder);
    const rel = vscode.workspace.asRelativePath(uri);
    const source: Source = {
      id: `repo:${folder.uri.toString()}`,
      kind: 'repo',
      label: folder.name,
      folder,
      uri,
      exists: false,
      config: parseConfig(''),
    };
    try {
      const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
      source.exists = true;
      source.config = parseConfig(text);
    } catch (err) {
      if (!isNotFound(err)) {
        // Unreadable (permissions, disk error …): show it and never write to it.
        source.exists = true;
        source.config = { buttons: [], groups: [], fatal: true, problems: [`Couldn't read ${rel}: ${errorMessage(err)}`] };
      }
    }
    if (problem) source.config.problems.unshift(problem);
    this.logProblems(rel, source);
    log.debug(`Loaded ${rel}: ${source.exists ? `${source.config.buttons.length} buttons, ${source.config.groups.length} groups` : 'no file'}`);
    return source;
  }

  private loadUser(): Source {
    const source: Source = { id: 'user', kind: 'user', label: 'Personal', exists: true, config: parseObject(this.userValues()) };
    this.logProblems('user settings', source);
    log.debug(`Loaded personal buttons: ${source.config.buttons.length} buttons, ${source.config.groups.length} groups`);
    return source;
  }

  /** Logs each problem once, not on every reload. */
  private logProblems(where: string, source: Source): void {
    for (const p of source.config.problems) {
      const key = `${where}\u0000${p}`;
      if (this.reported.has(key)) continue;
      this.reported.add(key);
      log.warn(`${where}: ${p}`);
    }
  }

  repoSources(): Source[] {
    return this.sources.filter(s => s.kind === 'repo');
  }

  userSource(): Source {
    return this.sources.find(s => s.kind === 'user') ?? this.loadUser();
  }

  source(id: string): Source | undefined {
    return this.sources.find(s => s.id === id);
  }

  allButtons(): ButtonRef[] {
    return this.sources.flatMap(source => source.config.buttons.map(item => ({ source, item })));
  }

  private userValues(): { groups: unknown[]; buttons: unknown[] } {
    const cfg = vscode.workspace.getConfiguration(SECTION);
    const groups = cfg.inspect<unknown>('groups')?.globalValue;
    const buttons = cfg.inspect<unknown>('buttons')?.globalValue;
    return {
      groups: Array.isArray(groups) ? groups : [],
      buttons: Array.isArray(buttons) ? buttons : [],
    };
  }

  /** Creates the board file with an empty template if it doesn't exist yet. Never overwrites. */
  ensureFile(source: Source): Promise<void> {
    return this.writes.run(async () => {
      if (source.kind !== 'repo' || !source.uri) return;
      if (await fileExists(source.uri)) return;
      await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(source.uri, '..'));
      await vscode.workspace.fs.writeFile(source.uri, new TextEncoder().encode(EMPTY_FILE));
      log.info(`Created ${vscode.workspace.asRelativePath(source.uri)}`);
      await this.reload();
    });
  }

  /**
   * Applies targeted edits to a source, one edit at a time. For a repository
   * file only the touched paths change; the rest of the file (comments, other
   * properties) stays. `what` describes the change for the log.
   */
  edit(source: Source, what: string, change: (editor: Editor) => void): Promise<void> {
    return this.writes.run(async () => {
      if (source.kind === 'user') await this.editUser(change);
      else await this.editFile(source, change);
      log.info(`${what} (${source.kind === 'user' ? 'user settings' : vscode.workspace.asRelativePath(source.uri!)})`);
      await this.reload();
    });
  }

  private async editUser(change: (editor: Editor) => void): Promise<void> {
    const before = this.userValues();
    const editor = new Editor(JSON.stringify(before, null, 2));
    change(editor);
    const after = JSON.parse(editor.text) as { groups?: unknown[]; buttons?: unknown[] };
    const cfg = vscode.workspace.getConfiguration(SECTION);
    if (JSON.stringify(after.groups ?? []) !== JSON.stringify(before.groups)) {
      await cfg.update('groups', after.groups ?? [], vscode.ConfigurationTarget.Global);
    }
    if (JSON.stringify(after.buttons ?? []) !== JSON.stringify(before.buttons)) {
      await cfg.update('buttons', after.buttons ?? [], vscode.ConfigurationTarget.Global);
    }
  }

  private async editFile(source: Source, change: (editor: Editor) => void): Promise<void> {
    const uri = source.uri!;
    const rel = vscode.workspace.asRelativePath(uri);

    if (!(await fileExists(uri))) {
      const editor = new Editor('');
      change(editor);
      await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(uri, '..'));
      await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(editor.text));
      log.info(`Created ${rel}`);
      return;
    }

    // Never touch a board file that has unsaved changes in an editor: those are the user's.
    const open = vscode.workspace.textDocuments.find(d => d.uri.toString() === uri.toString());
    if (open?.isDirty) {
      throw new Error(`${rel} has unsaved changes. Save or revert it first, then try again.`);
    }

    // Read and write on disk directly. Any read error stops the edit, so the file is never replaced.
    // An open editor reloads the new content by itself.
    let original: string;
    try {
      original = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    } catch (err) {
      throw new Error(`Couldn't read ${rel}, so it wasn't changed: ${errorMessage(err)}`);
    }
    const editor = new Editor(original);
    change(editor);
    if (editor.text === original) return;
    try {
      await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(editor.text));
    } catch (err) {
      throw new Error(`Couldn't save ${rel}: ${errorMessage(err)}`);
    }
  }

  dispose(): void {
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.watchers.forEach(w => w.dispose());
    this.disposables.forEach(d => d.dispose());
    this.changed.dispose();
  }
}

export function buttonsInGroup(source: Source, group: string | undefined): IndexedButton[] {
  return source.config.buttons.filter(b => (b.button.group || undefined) === group);
}

export type { ActionButton };
