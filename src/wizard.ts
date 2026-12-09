import * as vscode from 'vscode';
import { ActionButton } from './config';
import { ButtonRef, Source, Store } from './store';

const BACK = Symbol('back');
type Result<T> = T | typeof BACK | undefined;

interface StepInfo {
  title: string;
  step: number;
  total: number;
}

function inputStep(o: StepInfo & { value?: string; placeholder?: string; prompt?: string; validate?: (v: string) => string | undefined }): Promise<Result<string>> {
  return new Promise(resolve => {
    const box = vscode.window.createInputBox();
    box.title = o.title;
    box.step = o.step;
    box.totalSteps = o.total;
    box.value = o.value ?? '';
    box.placeholder = o.placeholder;
    box.prompt = o.prompt;
    box.ignoreFocusOut = true;
    box.buttons = o.step > 1 ? [vscode.QuickInputButtons.Back] : [];
    let done = false;
    const finish = (r: Result<string>) => {
      if (done) return;
      done = true;
      resolve(r);
      box.dispose();
    };
    box.onDidTriggerButton(b => { if (b === vscode.QuickInputButtons.Back) finish(BACK); });
    box.onDidChangeValue(v => { box.validationMessage = o.validate?.(v); });
    box.onDidAccept(() => {
      const msg = o.validate?.(box.value);
      if (msg) { box.validationMessage = msg; return; }
      finish(box.value.trim());
    });
    box.onDidHide(() => finish(undefined));
    box.show();
  });
}

interface Pick<V> extends vscode.QuickPickItem { value?: V }

function pickStep<V>(o: StepInfo & { items: Pick<V>[]; placeholder?: string; active?: V; many?: boolean; selected?: V[] }): Promise<Result<Pick<V>[]>> {
  return new Promise(resolve => {
    const qp = vscode.window.createQuickPick<Pick<V>>();
    qp.title = o.title;
    qp.step = o.step;
    qp.totalSteps = o.total;
    qp.placeholder = o.placeholder;
    qp.items = o.items;
    qp.canSelectMany = !!o.many;
    qp.ignoreFocusOut = true;
    qp.matchOnDescription = true;
    qp.buttons = o.step > 1 ? [vscode.QuickInputButtons.Back] : [];
    if (o.many && o.selected) qp.selectedItems = o.items.filter(i => i.value !== undefined && o.selected!.includes(i.value));
    if (!o.many && o.active !== undefined) {
      const active = o.items.find(i => i.value === o.active);
      if (active) qp.activeItems = [active];
    }
    let done = false;
    const finish = (r: Result<Pick<V>[]>) => {
      if (done) return;
      done = true;
      resolve(r);
      qp.dispose();
    };
    qp.onDidTriggerButton(b => { if (b === vscode.QuickInputButtons.Back) finish(BACK); });
    qp.onDidAccept(() => {
      const chosen = o.many ? [...qp.selectedItems] : [...(qp.selectedItems.length ? qp.selectedItems : qp.activeItems)];
      if (!o.many && !chosen.length) return;
      finish(chosen);
    });
    qp.onDidHide(() => finish(undefined));
    qp.show();
  });
}

// ---------- the wizard ----------

const NEW_GROUP = '\u0000new';
const NO_GROUP = '\u0000none';
const CUSTOM_ICON = '\u0000custom';

const ICONS: [string, string][] = [
  ['play', 'Run'], ['run-all', 'Run all'], ['debug-start', 'Start'], ['beaker', 'Test'], ['check', 'Check'],
  ['tools', 'Build'], ['package', 'Package'], ['rocket', 'Release'], ['cloud-upload', 'Deploy'], ['cloud-download', 'Download'],
  ['database', 'Database'], ['server', 'Server'], ['server-process', 'Service'], ['terminal', 'Terminal'], ['sync', 'Sync'],
  ['refresh', 'Refresh'], ['trash', 'Clean'], ['git-pull-request', 'Pull request'], ['git-merge', 'Merge'], ['gear', 'Settings'],
  ['bug', 'Debug'], ['globe', 'Web'], ['file-code', 'Code'], ['zap', 'Quick'], ['flame', 'Hot'], ['key', 'Secrets'],
  ['lock', 'Lock'], ['archive', 'Archive'], ['plug', 'Connect'], ['wand', 'Fix'], ['book', 'Docs'], ['graph', 'Report'],
];

type Option = 'statusBar' | 'confirm' | 'newTerminal';

interface State {
  mode: 'add' | 'edit';
  kind?: 'button' | 'group';
  sourceId?: string;
  presetSource: boolean;
  presetGroup: boolean;
  groupName?: string;
  label?: string;
  command?: string;
  group?: string; // a name, NEW_GROUP or NO_GROUP
  newGroup?: string;
  icon?: string;
  customIcon?: string;
  options: Option[];
}

interface Step {
  show: (s: State) => boolean;
  run: (s: State, info: StepInfo) => Promise<Result<true>>;
}

function title(s: State): string {
  if (s.mode === 'edit') return 'Edit Button';
  if (s.kind === 'group') return 'New Group';
  if (s.kind === 'button') return 'New Button';
  return 'Add to Command Board';
}

function sourceChoices(store: Store): Pick<string>[] {
  const repos = store.repoSources();
  const items: Pick<string>[] = repos.map(r => ({
    label: `$(repo) Repository${repos.length > 1 ? ` — ${r.label}` : ''}`,
    description: r.uri ? vscode.workspace.asRelativePath(r.uri, repos.length > 1) : '',
    detail: 'Shared with your team through Git',
    value: r.id,
  }));
  items.push({ label: '$(account) Only for me', description: 'User settings', detail: 'Not shared, shows up in every workspace', value: store.userSource().id });
  return items;
}

function steps(store: Store): Step[] {
  const src = (s: State): Source => store.source(s.sourceId!)!;
  return [
    {
      show: s => s.mode === 'add' && !s.kind,
      run: async (s, info) => {
        const r = await pickStep<'button' | 'group'>({
          ...info, title: title(s), placeholder: 'What do you want to add?',
          items: [
            { label: '$(play) Button', description: 'Runs a script or command', value: 'button' },
            { label: '$(folder) Group', description: 'Keeps buttons together', value: 'group' },
          ],
        });
        if (r === BACK || r === undefined) return r;
        s.kind = r[0].value;
        return true;
      },
    },
    {
      show: s => !s.presetSource,
      run: async (s, info) => {
        const r = await pickStep<string>({ ...info, title: title(s), placeholder: 'Where do you want to save it?', items: sourceChoices(store), active: s.sourceId });
        if (r === BACK || r === undefined) return r;
        if (s.sourceId !== r[0].value) s.group = undefined;
        s.sourceId = r[0].value;
        return true;
      },
    },
    {
      show: s => s.kind === 'group',
      run: async (s, info) => {
        const existing = src(s).config.groups;
        const r = await inputStep({
          ...info, title: title(s), value: s.groupName, placeholder: 'Docker', prompt: 'Name of the group',
          validate: v => !v.trim() ? 'Enter a name.' : existing.includes(v.trim()) ? 'A group with this name already exists.' : undefined,
        });
        if (r === BACK || r === undefined) return r;
        s.groupName = r;
        return true;
      },
    },
    {
      show: s => s.kind === 'button',
      run: async (s, info) => {
        const r = await inputStep({
          ...info, title: title(s), value: s.label, placeholder: 'Deploy staging', prompt: 'Text on the button',
          validate: v => (v.trim() ? undefined : 'Enter a name.'),
        });
        if (r === BACK || r === undefined) return r;
        s.label = r;
        return true;
      },
    },
    {
      show: s => s.kind === 'button',
      run: async (s, info) => {
        const r = await inputStep({
          ...info, title: title(s), value: s.command, placeholder: './scripts/deploy.sh staging',
          prompt: 'Command or script to run. Variables like ${workspaceFolder} and ${file} work too.',
          validate: v => (v.trim() ? undefined : 'Enter a command.'),
        });
        if (r === BACK || r === undefined) return r;
        s.command = r;
        return true;
      },
    },
    {
      show: s => s.kind === 'button' && !s.presetGroup,
      run: async (s, info) => {
        const items: Pick<string>[] = src(s).config.groups.map(g => ({ label: `$(folder) ${g}`, value: g }));
        items.push({ label: '$(new-folder) New group…', value: NEW_GROUP }, { label: '$(dash) No group', value: NO_GROUP });
        const r = await pickStep<string>({ ...info, title: title(s), placeholder: 'Which group?', items, active: s.group ?? NO_GROUP });
        if (r === BACK || r === undefined) return r;
        s.group = r[0].value;
        return true;
      },
    },
    {
      show: s => s.kind === 'button' && s.group === NEW_GROUP,
      run: async (s, info) => {
        const r = await inputStep({
          ...info, title: title(s), value: s.newGroup, placeholder: 'Docker', prompt: 'Name of the new group',
          validate: v => (v.trim() ? undefined : 'Enter a name.'),
        });
        if (r === BACK || r === undefined) return r;
        s.newGroup = r;
        return true;
      },
    },
    {
      show: s => s.kind === 'button',
      run: async (s, info) => {
        const items: Pick<string>[] = ICONS.map(([id, hint]) => ({ label: `$(${id}) ${id}`, description: hint, value: id }));
        const known = ICONS.some(([id]) => id === s.icon);
        if (s.icon && !known && s.icon !== CUSTOM_ICON) items.unshift({ label: `$(${s.icon}) ${s.icon}`, description: 'Current', value: s.icon });
        items.push({ label: '$(edit) Other icon…', description: 'Type any codicon name', value: CUSTOM_ICON });
        const r = await pickStep<string>({ ...info, title: title(s), placeholder: 'Pick an icon (type to filter)', items, active: s.icon ?? 'play' });
        if (r === BACK || r === undefined) return r;
        s.icon = r[0].value;
        return true;
      },
    },
    {
      show: s => s.kind === 'button' && s.icon === CUSTOM_ICON,
      run: async (s, info) => {
        const r = await inputStep({
          ...info, title: title(s), value: s.customIcon, placeholder: 'symbol-event',
          prompt: 'Codicon name. All names: code.visualstudio.com/api/references/icons-in-labels',
          validate: v => (/^[a-z0-9-]+(~spin)?$/.test(v.trim()) ? undefined : 'Use a codicon name, like rocket or cloud-upload.'),
        });
        if (r === BACK || r === undefined) return r;
        s.customIcon = r;
        return true;
      },
    },
    {
      show: s => s.kind === 'button',
      run: async (s, info) => {
        const r = await pickStep<Option>({
          ...info, title: title(s), placeholder: 'Options (press Enter to finish)', many: true, selected: s.options,
          items: [
            { label: '$(layout-statusbar) Show in status bar', value: 'statusBar' },
            { label: '$(warning) Ask for confirmation before running', value: 'confirm' },
            { label: '$(terminal) Run in a new terminal each time', value: 'newTerminal' },
          ],
        });
        if (r === BACK || r === undefined) return r;
        s.options = r.map(i => i.value!).filter(Boolean);
        return true;
      },
    },
  ];
}

async function drive(store: Store, state: State): Promise<boolean> {
  const all = steps(store);
  const history: number[] = [];
  const next = (from: number) => {
    for (let i = from + 1; i < all.length; i++) if (all[i].show(state)) return i;
    return -1;
  };
  let cur = next(-1);
  while (cur !== -1) {
    const visible = all.filter(st => st.show(state));
    const r = await all[cur].run(state, { title: '', step: visible.indexOf(all[cur]) + 1, total: visible.length });
    if (r === undefined) return false;
    if (r === BACK) {
      if (history.length) cur = history.pop()!;
      continue;
    }
    history.push(cur);
    cur = next(cur);
  }
  return true;
}

function finalGroup(s: State): string | undefined {
  if (s.group === NEW_GROUP) return s.newGroup;
  if (!s.group || s.group === NO_GROUP) return undefined;
  return s.group;
}

function applyFields(base: ActionButton, s: State): ActionButton {
  const b: ActionButton = { ...base, label: s.label!, command: s.command! };
  b.icon = s.icon === CUSTOM_ICON ? s.customIcon : s.icon;
  b.group = finalGroup(s);
  for (const o of ['statusBar', 'confirm', 'newTerminal'] as Option[]) b[o] = s.options.includes(o) ? true : undefined;
  return b;
}

export async function addWizard(store: Store, preset: { kind?: 'button' | 'group'; sourceId?: string; group?: string } = {}): Promise<void> {
  await store.reload();
  const choices = sourceChoices(store);
  const state: State = {
    mode: 'add',
    kind: preset.kind,
    sourceId: preset.sourceId ?? choices[0].value,
    presetSource: !!preset.sourceId || choices.length === 1,
    presetGroup: preset.group !== undefined,
    group: preset.group,
    icon: 'play',
    options: [],
  };
  if (!(await drive(store, state))) return;
  const source = store.source(state.sourceId!)!;

  if (state.kind === 'group') {
    await store.edit(source, `Added group "${state.groupName}"`, e => e.addGroup(state.groupName!));
    return;
  }
  const button = applyFields({ label: '', command: '' }, state);
  await store.edit(source, `Added "${button.label}"`, e => {
    if (button.group && !e.hasGroup(button.group)) e.addGroup(button.group);
    e.addButton(stripUndefined(button));
  });
  const where = source.kind === 'repo' ? vscode.workspace.asRelativePath(source.uri!, false) : 'your user settings';
  void vscode.window.setStatusBarMessage(`$(check) Added "${button.label}" to ${where}`, 4000);
}

export async function editWizard(store: Store, ref: ButtonRef): Promise<void> {
  const b = ref.item.button;
  const knownIcon = !b.icon || ICONS.some(([id]) => id === b.icon);
  const state: State = {
    mode: 'edit',
    kind: 'button',
    sourceId: ref.source.id,
    presetSource: true,
    presetGroup: false,
    label: b.label,
    command: b.command,
    group: b.group || NO_GROUP,
    icon: b.icon || 'play',
    customIcon: knownIcon ? undefined : b.icon,
    options: (['statusBar', 'confirm', 'newTerminal'] as Option[]).filter(o => b[o] === true),
  };
  if (!(await drive(store, state))) return;
  const updated = applyFields(b, state);
  await store.edit(ref.source, `Edited "${b.label}"${updated.label !== b.label ? ` (now "${updated.label}")` : ''}`, e => {
    e.checkButton(ref.item.index, b.label);
    if (updated.group && !e.hasGroup(updated.group)) e.addGroup(updated.group);
    e.updateButton(ref.item.index, updated);
  });
}

export function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}
