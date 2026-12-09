/*
 * Reading and editing Command Board files (.vscode/command-board.json).
 *
 * Everything here works on the file's text and changes only the paths it is
 * asked to change (buttons/..., groups/...). Comments, formatting and any other
 * properties in the file, including data from other tools, are left as they are.
 * No vscode import, so this can be tested with plain Node.
 */
import { applyEdits, FormattingOptions, getNodeValue, JSONPath, modify, parse, ParseError, parseTree, findNodeAtLocation, printParseErrorCode } from 'jsonc-parser';

export interface ActionButton {
  label: string;
  command: string;
  icon?: string;
  group?: string;
  statusBar?: boolean;
  confirm?: boolean;
  newTerminal?: boolean;
  cwd?: string;
  tooltip?: string;
  [key: string]: unknown;
}

/** A button plus its position in the file's buttons array. */
export interface IndexedButton {
  index: number;
  button: ActionButton;
}

export interface ParsedConfig {
  /** Valid buttons, in file order. */
  buttons: IndexedButton[];
  /** Group names in display order: the groups array first, then groups that only appear on buttons. */
  groups: string[];
  /** Problems found. If `fatal` is true the file must not be written. */
  problems: string[];
  fatal: boolean;
}

export const EMPTY_FILE = '{\n  "groups": [],\n  "buttons": []\n}\n';

export function groupName(entry: unknown): string | undefined {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object' && typeof (entry as { name?: unknown }).name === 'string') {
    return (entry as { name: string }).name;
  }
  return undefined;
}

export function parseConfig(text: string): ParsedConfig {
  if (text.trim() === '') {
    return { buttons: [], groups: [], problems: [], fatal: false };
  }
  const errors: ParseError[] = [];
  const root = parse(text, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length) {
    const lineOf = (offset: number) => text.slice(0, offset).split('\n').length;
    return {
      buttons: [], groups: [], fatal: true,
      problems: errors.slice(0, 3).map(e => `${printParseErrorCode(e.error)} on line ${lineOf(e.offset)}`),
    };
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    return { buttons: [], groups: [], problems: ['The file must contain a JSON object.'], fatal: true };
  }
  return parseObject(root as Record<string, unknown>);
}

export function parseObject(root: Record<string, unknown>): ParsedConfig {
  const problems: string[] = [];
  const buttons: IndexedButton[] = [];
  const groups: string[] = [];

  const rawGroups = root.groups;
  if (rawGroups !== undefined && !Array.isArray(rawGroups)) {
    problems.push('"groups" must be an array.');
  } else if (Array.isArray(rawGroups)) {
    for (const g of rawGroups) {
      const name = groupName(g);
      if (name !== undefined && !groups.includes(name)) groups.push(name);
    }
  }

  const rawButtons = root.buttons;
  if (rawButtons !== undefined && !Array.isArray(rawButtons)) {
    problems.push('"buttons" must be an array.');
  } else if (Array.isArray(rawButtons)) {
    rawButtons.forEach((b, index) => {
      if (!b || typeof b !== 'object' || Array.isArray(b)) {
        problems.push(`Button ${index + 1} isn't an object.`);
        return;
      }
      const button = b as ActionButton;
      if (typeof button.label !== 'string' || typeof button.command !== 'string') {
        problems.push(`Button ${index + 1} needs a "label" and a "command".`);
        return;
      }
      buttons.push({ index, button });
      if (typeof button.group === 'string' && button.group !== '' && !groups.includes(button.group)) {
        groups.push(button.group);
      }
    });
  }
  // Wrong types for groups/buttons would make our edits unsafe.
  const fatal = problems.some(p => p.startsWith('"'));
  return { buttons, groups, problems, fatal };
}

// ---------- editing ----------

export function detectFormatting(text: string): FormattingOptions {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  if (/^\t/m.test(text)) return { insertSpaces: false, tabSize: 4, eol };
  const m = /^( +)\S/m.exec(text);
  return { insertSpaces: true, tabSize: m ? Math.min(m[1].length, 8) : 2, eol };
}

/** A small helper that applies one targeted edit at a time. */
export class Editor {
  constructor(public text: string) {
    if (this.text.trim() === '') this.text = EMPTY_FILE;
    const parsed = parseConfig(this.text);
    if (parsed.fatal) {
      throw new Error(`The Command Board file has errors, so it wasn't changed: ${parsed.problems.join('; ')}`);
    }
  }

  private set(path: JSONPath, value: unknown, isArrayInsertion = false): void {
    const edits = modify(this.text, path, value, { formattingOptions: detectFormatting(this.text), isArrayInsertion });
    this.text = applyEdits(this.text, edits);
  }

  private value(path: JSONPath): unknown {
    const tree = parseTree(this.text, [], { allowTrailingComma: true });
    const node = tree && findNodeAtLocation(tree, path);
    return node ? getNodeValue(node) : undefined;
  }

  private buttons(): unknown[] {
    const v = this.value(['buttons']);
    return Array.isArray(v) ? v : [];
  }

  private groups(): unknown[] {
    const v = this.value(['groups']);
    return Array.isArray(v) ? v : [];
  }

  /** Throws if the button at `index` isn't the one the caller expects (file changed in between). */
  checkButton(index: number, expectedLabel: string): void {
    const b = this.buttons()[index] as ActionButton | undefined;
    if (!b || b.label !== expectedLabel) {
      throw new Error('The Command Board file changed in the meantime. Try again.');
    }
  }

  addButton(button: ActionButton, atIndex?: number): void {
    if (this.value(['buttons']) === undefined) {
      this.set(['buttons'], [button]);
    } else {
      this.set(['buttons', atIndex ?? -1], button, true);
    }
  }

  /** Updates only the properties that differ, so comments and unknown properties stay. */
  updateButton(index: number, updated: ActionButton): void {
    const current = (this.buttons()[index] ?? {}) as Record<string, unknown>;
    for (const key of Object.keys(current)) {
      if (!(key in updated) || updated[key] === undefined) this.set(['buttons', index, key], undefined);
    }
    for (const [key, value] of Object.entries(updated)) {
      if (value === undefined) continue;
      if (JSON.stringify(current[key]) !== JSON.stringify(value)) this.set(['buttons', index, key], value);
    }
  }

  deleteButton(index: number): void {
    this.set(['buttons', index], undefined);
  }

  getButton(index: number): ActionButton {
    return this.buttons()[index] as ActionButton;
  }

  /** Moves a button to `toIndex` (position in the array before the move) and sets its group. */
  moveButton(from: number, toIndex: number, group: string | undefined): void {
    const button = { ...(this.getButton(from) as ActionButton) };
    if (group) button.group = group; else delete button.group;
    this.deleteButton(from);
    const target = toIndex > from ? toIndex - 1 : toIndex;
    const length = this.buttons().length;
    this.addButton(button, target >= length ? -1 : target);
  }

  hasGroup(name: string): boolean {
    return this.groups().some(g => groupName(g) === name);
  }

  addGroup(name: string): void {
    if (this.hasGroup(name)) return;
    if (this.value(['groups']) === undefined) this.set(['groups'], [name]);
    else this.set(['groups', -1], name, true);
  }

  renameGroup(oldName: string, newName: string): void {
    const gi = this.groups().findIndex(g => groupName(g) === oldName);
    if (gi >= 0) {
      const entry = this.groups()[gi];
      this.set(typeof entry === 'string' ? ['groups', gi] : ['groups', gi, 'name'], newName);
    }
    this.buttons().forEach((b, i) => {
      if ((b as ActionButton)?.group === oldName) this.set(['buttons', i, 'group'], newName);
    });
  }

  deleteGroup(name: string, deleteButtons: boolean): void {
    const buttons = this.buttons();
    for (let i = buttons.length - 1; i >= 0; i--) {
      if ((buttons[i] as ActionButton)?.group !== name) continue;
      if (deleteButtons) this.deleteButton(i);
      else this.set(['buttons', i, 'group'], undefined);
    }
    const gi = this.groups().findIndex(g => groupName(g) === name);
    if (gi >= 0) this.set(['groups', gi], undefined);
  }
}
