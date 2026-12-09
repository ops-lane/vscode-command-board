// Runs test/integration/index.js in an isolated VS Code (own user data and extensions folders).
// Uses the VS Code installed on this machine when it can find it. Otherwise (for example in CI)
// @vscode/test-electron downloads VS Code once into .vscode-test/.
//   VSCODE_EXECUTABLE=/path/to/Code              use this VS Code binary
//   VSCODE_VERSION=1.90.0 npm run test:vscode   download and test a specific version (stable, insiders or x.y.z)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runTests } = require('@vscode/test-electron');

const INSTALLED = {
  darwin: ['/Applications/Visual Studio Code.app/Contents/MacOS/Code', path.join(os.homedir(), 'Applications/Visual Studio Code.app/Contents/MacOS/Code')],
  win32: [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe'), path.join(process.env.ProgramFiles || '', 'Microsoft VS Code', 'Code.exe')],
  linux: ['/usr/share/code/code', '/usr/bin/code-oss'],
};

function installedVSCode() {
  if (process.env.VSCODE_EXECUTABLE) return process.env.VSCODE_EXECUTABLE;
  if (process.env.VSCODE_VERSION || process.env.CI) return undefined; // explicit version, or CI: download
  return (INSTALLED[process.platform] || []).find(p => p && fs.existsSync(p));
}

async function main() {
  const root = path.resolve(__dirname, '..', '..');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'command-board-test-'));
  const ws = path.join(tmp, 'ws');
  fs.mkdirSync(path.join(ws, '.vscode'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'ud', 'User'), { recursive: true });
  const example = fs.readFileSync(path.join(root, 'example', '.vscode', 'command-board.json'), 'utf8')
    .replace('"groups":', '"otherTool": { "keep": true },\n  "groups":');
  fs.writeFileSync(path.join(ws, '.vscode', 'command-board.json'), example);
  fs.writeFileSync(path.join(tmp, 'ud', 'User', 'settings.json'), '{"window.restoreWindows": "none"}');

  const executable = installedVSCode();
  console.log(executable ? `Using installed VS Code: ${executable}` : `Downloading VS Code ${process.env.VSCODE_VERSION || 'stable'} (cached in .vscode-test/)`);
  try {
    await runTests({
      version: process.env.VSCODE_VERSION || 'stable',
      vscodeExecutablePath: executable,
      extensionDevelopmentPath: root,
      extensionTestsPath: path.join(__dirname, 'index.js'),
      launchArgs: [ws, '--disable-extensions', '--new-window', `--user-data-dir=${path.join(tmp, 'ud')}`, `--extensions-dir=${path.join(tmp, 'ext')}`],
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch(err => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
