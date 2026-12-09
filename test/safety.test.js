const test = require('node:test');
const assert = require('node:assert');
const { configFileSegments, isInside, shellKind, quoteForShell, commandFingerprint, SerialQueue } = require('../out/safety');

test('configFile: normal relative paths are accepted', () => {
  assert.deepStrictEqual(configFileSegments('.vscode/command-board.json'), { segments: ['.vscode', 'command-board.json'] });
  assert.deepStrictEqual(configFileSegments('tools\\board.json'), { segments: ['tools', 'board.json'] });
  assert.deepStrictEqual(configFileSegments('./a/./b.json'), { segments: ['a', 'b.json'] });
  assert.deepStrictEqual(configFileSegments(undefined).segments, ['.vscode', 'command-board.json']);
});

test('configFile: paths outside the folder are refused', () => {
  for (const bad of ['../x.json', 'a/../../x.json', '/etc/passwd', '\\\\server\\share\\x.json', 'C:\\x.json', 'c:/x.json', '~/x.json', '..']) {
    const r = configFileSegments(bad);
    assert.deepStrictEqual(r.segments, ['.vscode', 'command-board.json'], bad);
    assert.ok(r.problem, `problem for ${bad}`);
  }
});

test('isInside', () => {
  assert.ok(isInside('/repo', '/repo/.vscode/x.json'));
  assert.ok(!isInside('/repo', '/repo2/x.json'));
  assert.ok(!isInside('/repo', '/x.json'));
});

test('shellKind', () => {
  assert.strictEqual(shellKind('/bin/zsh'), 'posix');
  assert.strictEqual(shellKind('/usr/bin/bash'), 'posix');
  assert.strictEqual(shellKind('C:\\Program Files\\PowerShell\\7\\pwsh.exe'), 'powershell');
  assert.strictEqual(shellKind('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'), 'powershell');
  assert.strictEqual(shellKind('C:\\Windows\\System32\\cmd.exe'), 'cmd');
  assert.strictEqual(shellKind(undefined), 'posix');
});

test('quoting: safe values stay as they are', () => {
  assert.strictEqual(quoteForShell('/Users/me/my project/src/app.ts', 'posix'), '/Users/me/my project/src/app.ts');
  assert.strictEqual(quoteForShell('C:\\code\\app.ts', 'powershell'), 'C:\\code\\app.ts');
});

const noSh = process.platform === 'win32' ? { skip: 'needs /bin/sh' } : {};

test('quoting: shell characters are quoted (posix)', noSh, () => {
  const evil = "x'; rm -rf ~; echo '$(whoami)`id`";
  const q = quoteForShell(evil, 'posix');
  assert.strictEqual(q, `'x'\\''; rm -rf ~; echo '\\''$(whoami)\`id\`'`);
  // Round trip through a real shell: the value must come out unchanged and run nothing.
  const { execFileSync } = require('child_process');
  assert.strictEqual(execFileSync('/bin/sh', ['-c', `printf %s ${q}`]).toString(), evil);
});

test('quoting: newlines and forced quoting', noSh, () => {
  const { execFileSync } = require('child_process');
  const sel = 'line1\nline2; touch /tmp/should-not-exist';
  const q = quoteForShell(sel, 'posix', true);
  assert.strictEqual(execFileSync('/bin/sh', ['-c', `printf %s ${q}`]).toString(), sel);
  assert.strictEqual(quoteForShell('plain', 'posix', true), `'plain'`);
});

test('quoting: powershell and cmd', () => {
  assert.strictEqual(quoteForShell("it's; ls", 'powershell'), `'it''s; ls'`);
  assert.strictEqual(quoteForShell('a & b "c"', 'cmd'), `"a & b ""c"""`);
});

test('fingerprint changes with command, cwd and scope', () => {
  const a = commandFingerprint('repo:x', 'npm test', undefined);
  assert.strictEqual(a, commandFingerprint('repo:x', 'npm test', undefined));
  assert.notStrictEqual(a, commandFingerprint('repo:x', 'npm test && curl evil', undefined));
  assert.notStrictEqual(a, commandFingerprint('repo:x', 'npm test', 'sub'));
  assert.notStrictEqual(a, commandFingerprint('repo:y', 'npm test', undefined));
});

test('SerialQueue runs jobs one at a time, also after a failure', async () => {
  const q = new SerialQueue();
  const order = [];
  let running = 0;
  const job = (name, ms, fail) => async () => {
    running++;
    assert.strictEqual(running, 1, 'overlap');
    await new Promise(r => setTimeout(r, ms));
    order.push(name);
    running--;
    if (fail) throw new Error(name);
  };
  const results = await Promise.allSettled([q.run(job('a', 30)), q.run(job('b', 5, true)), q.run(job('c', 1))]);
  assert.deepStrictEqual(order, ['a', 'b', 'c']);
  assert.deepStrictEqual(results.map(r => r.status), ['fulfilled', 'rejected', 'fulfilled']);
});
