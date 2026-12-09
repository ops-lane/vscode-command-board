const test = require('node:test');
const assert = require('node:assert');
const { Editor, parseConfig } = require('../out/config');

const ORIGINAL = `{
    // Settings from another tool: must survive
    "otherTool": { "enabled": true, "list": [1, 2, 3] },
    "groups": ["Build", { "name": "Docker", "color": "blue" }],
    "buttons": [
        { "label": "Build", "command": "npm run build", "group": "Build", "custom": "keep me" }, // trailing comment
        { "label": "Up", "command": "docker compose up -d", "group": "Docker" }
    ],
    "zzz": "last"
}
`;

function json(text) { return require('jsonc-parser').parse(text); }

test('adding a button keeps comments, other keys and indentation', () => {
  const e = new Editor(ORIGINAL);
  e.addButton({ label: 'Test', command: 'npm test', statusBar: true });
  assert.match(e.text, /\/\/ Settings from another tool: must survive/);
  assert.match(e.text, /\/\/ trailing comment/);
  const o = json(e.text);
  assert.deepStrictEqual(o.otherTool, { enabled: true, list: [1, 2, 3] });
  assert.strictEqual(o.zzz, 'last');
  assert.strictEqual(o.buttons.length, 3);
  assert.strictEqual(o.buttons[2].label, 'Test');
  assert.match(e.text, /\n {8}\{/); // 4-space indentation kept
});

test('editing changes only the touched properties', () => {
  const e = new Editor(ORIGINAL);
  const b = e.getButton(0);
  e.updateButton(0, { ...b, command: 'npm run build:prod', statusBar: true });
  const o = json(e.text);
  assert.strictEqual(o.buttons[0].custom, 'keep me');
  assert.strictEqual(o.buttons[0].command, 'npm run build:prod');
  assert.strictEqual(o.buttons[0].statusBar, true);
  assert.deepStrictEqual(o.otherTool, { enabled: true, list: [1, 2, 3] });
  assert.match(e.text, /\/\/ trailing comment/);
  // every other line of the file is still there, unchanged
  const after = e.text.split('\n');
  for (const line of ORIGINAL.split('\n').filter(l => !l.includes('"label": "Build"'))) {
    assert.ok(after.includes(line), `line changed: ${line}`);
  }
});

test('removing an option removes just that property', () => {
  const e = new Editor(ORIGINAL);
  e.updateButton(0, { ...e.getButton(0), statusBar: true });
  e.updateButton(0, { ...e.getButton(0), statusBar: undefined });
  assert.strictEqual(json(e.text).buttons[0].statusBar, undefined);
  assert.strictEqual(json(e.text).buttons[0].custom, 'keep me');
});

test('delete, rename and delete group keep other data', () => {
  const e = new Editor(ORIGINAL);
  e.renameGroup('Docker', 'Containers');
  let o = json(e.text);
  assert.deepStrictEqual(o.groups[1], { name: 'Containers', color: 'blue' });
  assert.strictEqual(o.buttons[1].group, 'Containers');
  e.deleteGroup('Containers', false);
  o = json(e.text);
  assert.deepStrictEqual(o.groups, ['Build']);
  assert.strictEqual(o.buttons[1].group, undefined);
  e.deleteButton(1);
  o = json(e.text);
  assert.strictEqual(o.buttons.length, 1);
  assert.deepStrictEqual(o.otherTool, { enabled: true, list: [1, 2, 3] });
  assert.strictEqual(o.zzz, 'last');
});

test('moving a button between groups', () => {
  const e = new Editor(ORIGINAL);
  e.moveButton(0, 2, 'Docker'); // move Build to the end, into Docker
  const o = json(e.text);
  assert.deepStrictEqual(o.buttons.map(b => b.label), ['Up', 'Build']);
  assert.strictEqual(o.buttons[1].group, 'Docker');
  assert.strictEqual(o.buttons[1].custom, 'keep me');
  e.moveButton(1, 0, undefined);
  assert.deepStrictEqual(json(e.text).buttons.map(b => b.label), ['Build', 'Up']);
});

test('a file without buttons/groups gets them added, rest untouched', () => {
  const e = new Editor('{\n  "foo": 1\n}\n');
  e.addGroup('Build');
  e.addButton({ label: 'X', command: 'x', group: 'Build' });
  assert.deepStrictEqual(json(e.text), { foo: 1, groups: ['Build'], buttons: [{ label: 'X', command: 'x', group: 'Build' }] });
});

test('an empty file starts from the template', () => {
  const e = new Editor('');
  e.addButton({ label: 'X', command: 'x' });
  assert.deepStrictEqual(json(e.text), { groups: [], buttons: [{ label: 'X', command: 'x' }] });
});

test('a broken file is never written', () => {
  assert.throws(() => new Editor('{ "buttons": [ { "label": "x", }'), /has errors/);
  assert.throws(() => new Editor('[1, 2]'), /has errors/);
  assert.throws(() => new Editor('{ "buttons": "nope" }'), /has errors/);
});

test('changed file is detected before editing', () => {
  const e = new Editor(ORIGINAL);
  assert.throws(() => e.checkButton(0, 'Something else'), /changed in the meantime/);
  e.checkButton(0, 'Build');
});

test('parse: groups order and invalid buttons', () => {
  const p = parseConfig('{"groups":["B"],"buttons":[{"label":"a","command":"a","group":"A"},{"label":"no command"},{"label":"b","command":"b","group":"B"}]}');
  assert.deepStrictEqual(p.groups, ['B', 'A']);
  assert.deepStrictEqual(p.buttons.map(b => b.index), [0, 2]);
  assert.strictEqual(p.fatal, false);
  assert.strictEqual(p.problems.length, 1);
});

test('tabs and CRLF are kept', () => {
  const text = '{\r\n\t"buttons": [\r\n\t\t{ "label": "a", "command": "a" }\r\n\t]\r\n}\r\n';
  const e = new Editor(text);
  e.addButton({ label: 'b', command: 'b' });
  assert.ok(!/[^\r]\n/.test(e.text), 'only CRLF line endings');
  assert.match(e.text, /\r\n\t\t\{/);
});
