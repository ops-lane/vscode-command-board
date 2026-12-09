import * as vscode from 'vscode';
import { errorMessage, log, reportError } from './log';
import { Runner } from './runner';
import { StatusBar } from './statusBar';
import { ButtonRef, Source, Store } from './store';
import { BoardTree, Node } from './tree';
import { addWizard, editWizard, stripUndefined } from './wizard';

interface ButtonArg { sourceId: string; index: number; label: string }

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  log.info(`Command Board ${context.extension.packageJSON.version} starting`);
  const store = new Store();
  const runner = new Runner(context.workspaceState);
  const statusBar = new StatusBar(store);
  const tree = new BoardTree(store);
  const view = vscode.window.createTreeView('commandBoard.view', {
    treeDataProvider: tree,
    dragAndDropController: tree,
    showCollapseAll: true,
  });
  context.subscriptions.push(log, store, runner, statusBar, view);

  const ref = (arg: ButtonArg | undefined): ButtonRef | undefined => {
    if (!arg) return undefined;
    const source = store.source(arg.sourceId);
    const item = source?.config.buttons.find(b => b.index === arg.index && b.button.label === arg.label);
    if (!source || !item) {
      log.warn(`Button "${arg.label}" not found at position ${arg.index}; reloading`);
      void vscode.window.showWarningMessage('This button no longer exists. The list has been reloaded.');
      store.scheduleReload();
      return undefined;
    }
    return { source, item };
  };

  const command = (id: string, fn: (...args: any[]) => unknown) =>
    context.subscriptions.push(vscode.commands.registerCommand(id, async (...args: any[]) => {
      try {
        await fn(...args);
      } catch (err) {
        reportError(id, err);
      }
    }));

  const openSource = async (source: Source) => {
    if (source.kind === 'user') {
      await vscode.commands.executeCommand('workbench.action.openSettingsJson');
      return;
    }
    await store.ensureFile(source);
    await vscode.window.showTextDocument(source.uri!);
  };

  command('commandBoard.run', async (arg?: ButtonArg) => {
    if (!arg) return vscode.commands.executeCommand('commandBoard.runPick');
    const r = ref(arg);
    if (r) await runner.run(r);
  });

  command('commandBoard.runPick', async () => {
    await store.reload();
    const all = store.allButtons();
    if (!all.length) {
      const add = await vscode.window.showInformationMessage('No buttons on your Command Board yet.', 'Add Button');
      if (add) await addWizard(store, { kind: 'button' });
      return;
    }
    type Item = vscode.QuickPickItem & { ref?: ButtonRef };
    const items: Item[] = [];
    const multiSource = new Set(all.map(r => r.source.id)).size > 1;
    let lastHeader = '';
    for (const source of store.sources) {
      const order = [...source.config.groups, undefined];
      for (const g of order) {
        for (const r of all.filter(x => x.source === source && (x.item.button.group || undefined) === g)) {
          const header = [multiSource ? source.label : '', g ?? ''].filter(Boolean).join(' · ');
          if (header !== lastHeader) {
            items.push({ label: header, kind: vscode.QuickPickItemKind.Separator });
            lastHeader = header;
          }
          items.push({ label: `$(${r.item.button.icon || 'play'}) ${r.item.button.label}`, detail: r.item.button.command, ref: r });
        }
      }
    }
    const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Pick a button to run', matchOnDetail: true });
    if (picked?.ref) await runner.run(picked.ref);
  });

  command('commandBoard.add', () => addWizard(store));
  command('commandBoard.addToGroup', (node: Node) => {
    if (node?.type === 'group') return addWizard(store, { kind: 'button', sourceId: node.sourceId, group: node.name });
  });
  command('commandBoard.addToSource', (node: Node) => addWizard(store, { sourceId: node?.sourceId }));

  command('commandBoard.openConfig', async () => {
    await store.reload();
    const repos = store.repoSources();
    if (repos.length === 0) return openSource(store.userSource());
    if (repos.length === 1) return openSource(repos[0]);
    const pick = await vscode.window.showQuickPick(
      [...repos, store.userSource()].map(s => ({ label: s.kind === 'user' ? '$(account) Personal' : `$(repo) ${s.label}`, description: s.uri ? vscode.workspace.asRelativePath(s.uri, true) : 'User settings', s })),
      { placeHolder: 'Which board file?' },
    );
    if (pick) await openSource(pick.s);
  });
  command('commandBoard.openSourceConfig', (node: Node) => {
    const s = node && store.source(node.sourceId);
    if (s) return openSource(s);
  });
  command('commandBoard.refresh', () => store.reload());

  command('commandBoard.edit', async (arg: ButtonArg) => {
    const r = ref(arg);
    if (r) await editWizard(store, r);
  });

  command('commandBoard.duplicate', async (arg: ButtonArg) => {
    const r = ref(arg);
    if (!r) return;
    await store.edit(r.source, `Duplicated "${r.item.button.label}"`, e => {
      e.checkButton(r.item.index, r.item.button.label);
      const copy = { ...e.getButton(r.item.index), label: `${r.item.button.label} (copy)` };
      e.addButton(copy, r.item.index + 1);
    });
  });

  command('commandBoard.delete', async (arg: ButtonArg) => {
    const r = ref(arg);
    if (!r) return;
    const ok = await vscode.window.showWarningMessage(`Delete "${r.item.button.label}"?`, { modal: true }, 'Delete');
    if (ok !== 'Delete') return;
    await store.edit(r.source, `Deleted "${r.item.button.label}"`, e => {
      e.checkButton(r.item.index, r.item.button.label);
      e.deleteButton(r.item.index);
    });
  });

  const setStatusBar = (on: boolean) => async (arg: ButtonArg) => {
    const r = ref(arg);
    if (!r) return;
    await store.edit(r.source, `${on ? 'Showed' : 'Hid'} "${r.item.button.label}" ${on ? 'in' : 'from'} the status bar`, e => {
      e.checkButton(r.item.index, r.item.button.label);
      e.updateButton(r.item.index, stripUndefined({ ...e.getButton(r.item.index), statusBar: on ? true : undefined }));
    });
  };
  command('commandBoard.showInStatusBar', setStatusBar(true));
  command('commandBoard.hideFromStatusBar', setStatusBar(false));

  command('commandBoard.renameGroup', async (node: Node) => {
    if (node?.type !== 'group') return;
    const source = store.source(node.sourceId);
    if (!source) return;
    const name = await vscode.window.showInputBox({
      title: 'Rename Group',
      value: node.name,
      validateInput: v => !v.trim() ? 'Enter a name.' : v.trim() !== node.name && source.config.groups.includes(v.trim()) ? 'A group with this name already exists.' : undefined,
    });
    if (!name || name.trim() === node.name) return;
    await store.edit(source, `Renamed group "${node.name}" to "${name.trim()}"`, e => e.renameGroup(node.name, name.trim()));
  });

  command('commandBoard.deleteGroup', async (node: Node) => {
    if (node?.type !== 'group') return;
    const source = store.source(node.sourceId);
    if (!source) return;
    const count = source.config.buttons.filter(b => b.button.group === node.name).length;
    if (count === 0) {
      const ok = await vscode.window.showWarningMessage(`Delete group "${node.name}"?`, { modal: true }, 'Delete');
      if (ok === 'Delete') await store.edit(source, `Deleted group "${node.name}"`, e => e.deleteGroup(node.name, false));
      return;
    }
    const all = 'Delete Group and Buttons';
    const keep = 'Keep Buttons';
    const choice = await vscode.window.showWarningMessage(
      `Delete group "${node.name}"?`,
      { modal: true, detail: `It has ${count} button${count === 1 ? '' : 's'}. You can keep them without a group.` },
      all, keep,
    );
    if (!choice) return;
    await store.edit(source, `Deleted group "${node.name}"${choice === all ? ` and its ${count} buttons` : ''}`, e => e.deleteGroup(node.name, choice === all));
  });

  try {
    await store.reload();
    log.info(`Loaded ${store.allButtons().length} buttons from ${store.sources.length} sources`);
  } catch (err) {
    // Keep the extension running: the board shows up after the next change or Reload.
    log.error(`Loading the board failed: ${errorMessage(err)}`);
  }
}

export function deactivate(): void {}
