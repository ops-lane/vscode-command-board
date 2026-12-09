import * as vscode from 'vscode';
import { log, reportError } from './log';
import { escapeMd } from './statusBar';
import { buttonsInGroup, Source, Store } from './store';

export type Node =
  | { type: 'source'; sourceId: string }
  | { type: 'group'; sourceId: string; name: string }
  | { type: 'button'; sourceId: string; index: number; label: string }
  | { type: 'problem'; sourceId: string; message: string };

const MIME = 'application/vnd.code.tree.commandboard.view';

export class BoardTree implements vscode.TreeDataProvider<Node>, vscode.TreeDragAndDropController<Node> {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  readonly dragMimeTypes = [MIME];
  readonly dropMimeTypes = [MIME];

  constructor(private store: Store) {
    store.onDidChange(() => this.changed.fire(undefined));
  }

  getChildren(node?: Node): Node[] {
    if (!node) {
      const repos = this.store.repoSources();
      const user = this.store.userSource();
      if (!user) return [];
      const userNode: Node[] = hasItems(user) ? [{ type: 'source', sourceId: user.id }] : [];
      if (repos.length === 0) return this.sourceChildren(user);
      if (repos.length === 1) {
        const children = this.sourceChildren(repos[0]);
        return children.length || userNode.length ? [...children, ...userNode] : [];
      }
      return [...repos.map((s): Node => ({ type: 'source', sourceId: s.id })), ...userNode];
    }
    const source = this.store.source(node.sourceId);
    if (!source) return [];
    if (node.type === 'source') return this.sourceChildren(source);
    if (node.type === 'group') {
      return buttonsInGroup(source, node.name).map(b => buttonNode(source, b.index, b.button.label));
    }
    return [];
  }

  private sourceChildren(source: Source): Node[] {
    const problems: Node[] = source.config.problems.map(message => ({ type: 'problem', sourceId: source.id, message }));
    if (source.config.fatal) return problems;
    const groups: Node[] = source.config.groups.map(name => ({ type: 'group', sourceId: source.id, name }));
    const loose = buttonsInGroup(source, undefined).map(b => buttonNode(source, b.index, b.button.label));
    return [...problems, ...groups, ...loose];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const source = this.store.source(node.sourceId);
    switch (node.type) {
      case 'source': {
        const item = new vscode.TreeItem(source?.label ?? '', vscode.TreeItemCollapsibleState.Expanded);
        item.id = node.sourceId;
        item.contextValue = 'source';
        item.iconPath = new vscode.ThemeIcon(source?.kind === 'user' ? 'account' : 'repo');
        item.description = source?.kind === 'user' ? 'only for you' : source?.uri ? vscode.workspace.asRelativePath(source.uri, false) : '';
        return item;
      }
      case 'group': {
        const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Expanded);
        item.id = `${node.sourceId}::group::${node.name}`;
        item.contextValue = 'group';
        return item;
      }
      case 'button': {
        const b = source?.config.buttons.find(x => x.index === node.index)?.button;
        const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
        item.id = `${node.sourceId}::button::${node.index}::${node.label}`;
        item.iconPath = new vscode.ThemeIcon(b?.icon || 'play');
        item.contextValue = b?.statusBar ? 'button:statusbar' : 'button';
        const flags = [b?.statusBar && 'status bar', b?.confirm && 'asks first', b?.newTerminal && 'new terminal'].filter(Boolean);
        item.description = flags.length ? flags.join(' · ') : undefined;
        if (b) {
          const tip = new vscode.MarkdownString();
          tip.appendMarkdown(`**${escapeMd(b.label)}**${b.tooltip ? ` — ${escapeMd(String(b.tooltip))}` : ''}\n\n`);
          tip.appendCodeblock(b.command, 'shell');
          item.tooltip = tip;
        }
        item.command = { title: 'Run', command: 'commandBoard.run', arguments: [node] };
        return item;
      }
      case 'problem': {
        const item = new vscode.TreeItem(node.message, vscode.TreeItemCollapsibleState.None);
        item.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsWarningIcon.foreground'));
        item.tooltip = 'Click to open the file';
        if (source?.uri) item.command = { title: 'Open', command: 'vscode.open', arguments: [source.uri] };
        else item.command = { title: 'Open', command: 'workbench.action.openSettingsJson' };
        return item;
      }
    }
  }

  // ---------- drag and drop ----------

  handleDrag(nodes: readonly Node[], data: vscode.DataTransfer): void {
    const buttons = nodes.filter(n => n.type === 'button');
    if (buttons.length) data.set(MIME, new vscode.DataTransferItem(buttons));
  }

  async handleDrop(target: Node | undefined, data: vscode.DataTransfer): Promise<void> {
    const dragged = (data.get(MIME)?.value as Node[] | undefined)?.find(n => n.type === 'button');
    if (!dragged || dragged.type !== 'button') return;

    let sourceId: string | undefined;
    let group: string | undefined;
    let to: number | undefined;
    if (!target) {
      const repos = this.store.repoSources();
      sourceId = repos.length === 1 ? repos[0].id : repos.length === 0 ? this.store.userSource().id : undefined;
    } else if (target.type === 'source') {
      sourceId = target.sourceId;
    } else if (target.type === 'group') {
      sourceId = target.sourceId;
      group = target.name;
      const inGroup = buttonsInGroup(this.store.source(sourceId)!, group);
      if (inGroup.length) to = inGroup[inGroup.length - 1].index + 1;
    } else if (target.type === 'button') {
      if (target.sourceId === dragged.sourceId && target.index === dragged.index) return;
      sourceId = target.sourceId;
      const src = this.store.source(sourceId);
      group = src?.config.buttons.find(b => b.index === target.index)?.button.group || undefined;
      to = target.index;
    } else {
      return;
    }
    if (!sourceId) return;
    if (sourceId !== dragged.sourceId) {
      log.info(`Drop refused: "${dragged.label}" can't move to another file`);
      void vscode.window.showInformationMessage('Buttons can only be moved within the same file. Use Duplicate and Delete to move a button elsewhere.');
      return;
    }
    const source = this.store.source(sourceId)!;
    try {
      await this.store.edit(source, `Moved "${dragged.label}"${group ? ` to group "${group}"` : ''}`, e => {
        e.checkButton(dragged.index, dragged.label);
        e.moveButton(dragged.index, to ?? Number.MAX_SAFE_INTEGER, group);
      });
    } catch (err) {
      reportError('Moving a button', err);
    }
  }
}

function buttonNode(source: Source, index: number, label: string): Node {
  return { type: 'button', sourceId: source.id, index, label };
}

function hasItems(source: Source): boolean {
  return source.config.buttons.length > 0 || source.config.groups.length > 0 || source.config.problems.length > 0;
}
