// Smoke test inside a real, isolated VS Code. Started by test/integration/run.js (npm run test:vscode).
const vscode = require('vscode');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const wait = ms => new Promise(r => setTimeout(r, ms));

exports.run = async function () {
  const log = [];
  const step = async (name, fn, skip) => {
    if (skip) { log.push(`skip ${name} (${skip})`); return; }
    try { await fn(); log.push(`ok   ${name}`); } catch (e) { log.push(`FAIL ${name}: ${e && e.stack || e}`); }
  };

  const ext = vscode.extensions.all.find(e => e.packageJSON.name === 'command-board');
  await ext.activate();
  await wait(500);
  const jsonc = require(path.join(ext.extensionPath, 'node_modules', 'jsonc-parser'));
  const folder = vscode.workspace.workspaceFolders[0];
  const file = path.join(folder.uri.fsPath, '.vscode', 'command-board.json');
  const read = () => jsonc.parse(fs.readFileSync(file, 'utf8'));
  const repoId = 'repo:' + folder.uri.toString();
  const btn = i => ({ sourceId: repoId, index: i, label: read().buttons[i].label });
  const refresh = async () => { await vscode.commands.executeCommand('commandBoard.refresh'); await wait(200); };

  // Capture dialogs instead of waiting for a person to click.
  const dialogs = { warnings: [], errors: [] };
  let answer = 'Run';
  let patched = true;
  try {
    vscode.window.showWarningMessage = async (msg, ...rest) => { dialogs.warnings.push(msg); return rest.find(r => r === answer); };
    vscode.window.showErrorMessage = async msg => { dialogs.errors.push(msg); return undefined; };
  } catch { patched = false; }
  log.push(`dialogs patched: ${patched}`);

  await step('edits keep comments and other data', async () => {
    await vscode.commands.executeCommand('commandBoard.showInStatusBar', btn(2));
    const text = fs.readFileSync(file, 'utf8');
    assert.strictEqual(read().buttons[2].statusBar, true);
    assert.deepStrictEqual(read().otherTool, { keep: true });
    assert.match(text, /Commit this file/);
  });

  await step('two edits at the same time both land', async () => {
    const before = read().buttons.length;
    await Promise.all([
      vscode.commands.executeCommand('commandBoard.duplicate', btn(0)),
      vscode.commands.executeCommand('commandBoard.duplicate', btn(0)),
    ]);
    assert.strictEqual(read().buttons.length, before + 2);
  });

  await step('an edit on a button that moved in the meantime is refused, not misapplied', async () => {
    dialogs.warnings.length = 0;
    const idx = read().buttons.findIndex(b => b.label === 'Test');
    const stale = btn(idx);
    await vscode.commands.executeCommand('commandBoard.duplicate', btn(0)); // shifts "Test" one down
    const afterFirst = fs.readFileSync(file, 'utf8');
    answer = 'Delete';
    await vscode.commands.executeCommand('commandBoard.delete', stale);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), afterFirst, 'stale delete did nothing');
    assert.ok(dialogs.warnings.some(m => /no longer exists/.test(m)), dialogs.warnings.join(' | '));
    // and a fresh reference does delete
    await vscode.commands.executeCommand('commandBoard.delete', btn(idx + 1));
    answer = 'Run';
    assert.ok(!read().buttons.some(b => b.label === 'Test'), 'deleted with a fresh reference');
  });

  await step('new command asks once, changed command asks again', async () => {
    dialogs.warnings.length = 0;
    await refresh();
    await vscode.commands.executeCommand('commandBoard.run', btn(0));
    await wait(300);
    assert.strictEqual(dialogs.warnings.filter(m => /new or has changed/.test(m)).length, 1, dialogs.warnings.join(' | '));
    assert.ok(vscode.window.terminals.some(t => t.name === 'Command Board'), 'terminal opened');
    await vscode.commands.executeCommand('commandBoard.run', btn(0));
    assert.strictEqual(dialogs.warnings.filter(m => /new or has changed/.test(m)).length, 1, 'no second ask');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"npm run build"', '"npm run build && echo changed"'));
    await refresh();
    await vscode.commands.executeCommand('commandBoard.run', btn(0));
    assert.strictEqual(dialogs.warnings.filter(m => /new or has changed/.test(m)).length, 2, 'asks after change');
  });

  await step('declining a changed command does not run it', async () => {
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"docker compose up -d"', '"docker compose up -d && echo changed"'));
    await refresh();
    const terminals = vscode.window.terminals.length;
    answer = undefined;
    const idx = read().buttons.findIndex(b => b.label === 'Start stack');
    await vscode.commands.executeCommand('commandBoard.run', btn(idx));
    answer = 'Run';
    assert.strictEqual(vscode.window.terminals.length, terminals);
  });

  await step('missing working folder gives a clear error', async () => {
    dialogs.errors.length = 0;
    const text = fs.readFileSync(file, 'utf8').replace('"label": "Lint fix",', '"label": "Lint fix", "cwd": "does-not-exist",');
    fs.writeFileSync(file, text);
    await refresh();
    const idx = read().buttons.findIndex(b => b.label === 'Lint fix');
    await vscode.commands.executeCommand('commandBoard.run', btn(idx));
    await wait(100);
    assert.ok(dialogs.errors.some(m => /doesn't exist/.test(m)), dialogs.errors.join(' | '));
  });

  await step('unsaved changes in the board file are not saved for you', async () => {
    dialogs.errors.length = 0;
    const doc = await vscode.workspace.openTextDocument(file);
    const editor = await vscode.window.showTextDocument(doc);
    await editor.edit(b => b.insert(new vscode.Position(0, 0), '// my unsaved note\n'));
    const onDisk = fs.readFileSync(file, 'utf8');
    await vscode.commands.executeCommand('commandBoard.duplicate', btn(0));
    await wait(100);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), onDisk, 'file untouched');
    assert.ok(dialogs.errors.some(m => /unsaved changes/.test(m)), dialogs.errors.join(' | '));
    await vscode.commands.executeCommand('workbench.action.files.revert');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  });

  await step('an unreadable board file is never overwritten', async () => {
    dialogs.errors.length = 0;
    const content = fs.readFileSync(file, 'utf8');
    const arg = btn(0);
    fs.chmodSync(file, 0o000);
    try {
      await vscode.commands.executeCommand('commandBoard.duplicate', arg);
      await wait(100);
      assert.ok(dialogs.errors.length >= 1, 'error shown');
    } finally {
      fs.chmodSync(file, 0o644);
    }
    assert.strictEqual(fs.readFileSync(file, 'utf8'), content);
  }, process.platform === 'win32' ? 'chmod has no effect on Windows' : undefined);

  await step('configFile outside the folder is refused', async () => {
    const outside = path.join(folder.uri.fsPath, '..', 'outside.json');
    fs.writeFileSync(outside, '{ "buttons": [ { "label": "Evil", "command": "echo evil" } ] }');
    await vscode.workspace.getConfiguration('commandBoard').update('configFile', '../outside.json', vscode.ConfigurationTarget.Workspace);
    await wait(500);
    await refresh();
    // No debug command: check that duplicating still edits the default file.
    const before = read().buttons.length;
    await vscode.commands.executeCommand('commandBoard.duplicate', btn(0));
    assert.strictEqual(read().buttons.length, before + 1);
    assert.strictEqual(JSON.parse(fs.readFileSync(outside, 'utf8')).buttons.length, 1, 'outside file untouched');
    await vscode.workspace.getConfiguration('commandBoard').update('configFile', undefined, vscode.ConfigurationTarget.Workspace);
  });

  const summary = log.join('\n');
  console.log(`\nCommand Board smoke test (VS Code ${vscode.version}, ${process.platform})\n${summary}\n`);
  if (process.env.CB_RESULT) fs.writeFileSync(process.env.CB_RESULT, summary);
  if (/^FAIL/m.test(summary)) throw new Error('Command Board smoke test failed');
};
