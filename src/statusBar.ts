import * as vscode from 'vscode';
import { Store } from './store';

export class StatusBar implements vscode.Disposable {
  private items: vscode.StatusBarItem[] = [];
  private sub: vscode.Disposable;

  constructor(private store: Store) {
    this.sub = store.onDidChange(() => this.render());
  }

  render(): void {
    this.items.forEach(i => i.dispose());
    this.items = [];
    let priority = 100;
    for (const ref of this.store.allButtons()) {
      const b = ref.item.button;
      if (!b.statusBar) continue;
      const item = vscode.window.createStatusBarItem(`commandBoard.button.${this.items.length}`, vscode.StatusBarAlignment.Left, priority--);
      item.name = `Command Board: ${b.label}`;
      item.text = `$(${b.icon || 'play'}) ${b.label}`;
      const tip = new vscode.MarkdownString();
      tip.appendMarkdown(`**${escapeMd(b.label)}**${b.tooltip ? ` — ${escapeMd(String(b.tooltip))}` : ''}\n\n`);
      tip.appendCodeblock(b.command, 'shell');
      item.tooltip = tip;
      item.command = { title: 'Run', command: 'commandBoard.run', arguments: [{ sourceId: ref.source.id, index: ref.item.index, label: b.label }] };
      item.show();
      this.items.push(item);
    }
    if (vscode.workspace.getConfiguration('commandBoard').get<boolean>('showRunButtonInStatusBar', true) && this.store.allButtons().length) {
      const all = vscode.window.createStatusBarItem('commandBoard.runPick', vscode.StatusBarAlignment.Left, priority--);
      all.name = 'Command Board';
      all.text = '$(zap)';
      all.tooltip = 'Command Board: run a button…';
      all.command = 'commandBoard.runPick';
      all.show();
      this.items.push(all);
    }
  }

  dispose(): void {
    this.sub.dispose();
    this.items.forEach(i => i.dispose());
  }
}

export function escapeMd(s: string): string {
  return s.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, '\\$&');
}
