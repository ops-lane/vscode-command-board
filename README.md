# Command Board

Run your scripts and commands with one click from a sidebar board and the status bar. Buttons are stored in your repo, so your whole team shares them.

**Command Board** gives your project a board of buttons in VS Code. Add a button for any script or command (build, test, start Docker, deploy) and run it with one click from the sidebar or the status bar. Buttons are saved in `.vscode/command-board.json`, so they live in your repository and everyone on the team gets the same board. Personal buttons that are only for you are supported too.

## Features

- **Board in the sidebar**: the ⚡ icon in the activity bar opens your buttons, organized in groups. Click a button to run it.
- **Status bar buttons**: any button can also appear in the status bar. The ⚡ item there opens a list of all buttons.
- **Wizard**: add buttons and groups step by step with the **+** button, or with **Command Board: Add Button or Group** in the Command Palette.
- **Right-click** a button to edit, duplicate or delete it, or to show it in or hide it from the status bar. Right-click a group to add a button to it, rename it or delete it.
- **Drag and drop** buttons to reorder them or move them to another group.
- **Personal buttons**: save buttons for yourself only. They go in your user settings and show up in every workspace.
- **Multi-root workspaces**: each folder has its own board file.

## Installation

### From GitHub Releases

Download `command-board.vsix` from the [latest release](https://github.com/ops-lane/vscode-command-board/releases/latest), then in VS Code open the Extensions view, click `···` and choose **Install from VSIX…**.

Or from the command line:

```bash
curl -fsSL -o /tmp/command-board.vsix https://github.com/ops-lane/vscode-command-board/releases/latest/download/command-board.vsix && code --install-extension /tmp/command-board.vsix --force
```

Run the same command again to update.

Every release is built by GitHub Actions from its tag, with a signed build provenance. To check that a `.vsix` really comes from this repository:

```bash
gh attestation verify command-board.vsix --repo ops-lane/vscode-command-board
```

## command-board.json

```jsonc
{
  "groups": ["Build", "Docker"],
  "buttons": [
    { "label": "Build", "icon": "tools", "command": "npm run build", "group": "Build", "statusBar": true },
    { "label": "DB reset", "icon": "database", "command": "docker compose down -v && docker compose up -d", "group": "Docker", "confirm": true }
  ]
}
```

| Property | Description |
|---|---|
| `label` | Text on the button (required) |
| `command` | Shell command or script to run in a terminal (required) |
| `icon` | [Codicon](https://code.visualstudio.com/api/references/icons-in-labels#icon-listing) name, for example `rocket` or `cloud-upload` |
| `group` | Name of the group |
| `statusBar` | Also show the button in the status bar |
| `confirm` | Ask for confirmation before running |
| `newTerminal` | Run in a new terminal each time instead of the shared "Command Board" terminal |
| `cwd` | Working directory, relative to the workspace folder |
| `tooltip` | Extra text on hover |

Variables in `command` and `cwd`: `${workspaceFolder}`, `${workspaceFolderBasename}`, `${file}`, `${fileBasename}`, `${fileBasenameNoExtension}`, `${fileDirname}`, `${fileExtname}`, `${relativeFile}`, `${lineNumber}`, `${selectedText}`, `${userHome}`, `${pathSeparator}` and `${env:NAME}`.

In `command`, a value is quoted for your shell (bash, zsh, PowerShell) when it contains characters the shell would interpret, such as `;`, `|`, `$` or quotes. `${selectedText}` is always quoted. That way a file name or a selection can't add commands of its own. Plain paths are inserted as they are, so wrap them in double quotes yourself if they can contain spaces. With `cmd.exe`, quoting is best effort: it still expands `%VAR%`.

The file gets autocomplete and validation in VS Code. A full example is in [example/.vscode/command-board.json](example/.vscode/command-board.json).

### Your file stays yours

Command Board only edits the part it changes (a single button or group). Comments, formatting, the order of properties, properties it doesn't know and any other data in the file stay as they are. If the file contains a syntax error, Command Board doesn't write to it and shows the problem on the board.

## Settings

| Setting | Default | Description |
|---|---|---|
| `commandBoard.configFile` | `.vscode/command-board.json` | Path of the board file, relative to the workspace folder (must stay inside it) |
| `commandBoard.showRunButtonInStatusBar` | `true` | Show the ⚡ item in the status bar |
| `commandBoard.confirmNewCommands` | `true` | Ask before running a repository button whose command is new or changed (user settings only) |
| `commandBoard.buttons` / `commandBoard.groups` | `[]` | Your personal buttons and groups (user settings) |

## Security

Buttons from a repository run commands on your machine, and anyone with access to the repository can change them. Command Board protects you in these ways:

- **Workspace Trust**: buttons from the repository only run after you trust the workspace. Your personal buttons always work.
- **New or changed commands**: the first time you run a repository button, and after its command changes (for example after a `git pull`), Command Board shows the command and asks before running it. Turn this off with `commandBoard.confirmNewCommands` in your user settings; a repository can't turn it off.
- **Board file location**: `commandBoard.configFile` must stay inside the workspace folder, and in an untrusted workspace the repository's value is ignored.
- **Safe edits**: Command Board never writes to a file it can't read or that has errors, never saves a board file with unsaved changes of yours, and makes one change at a time.

## Logging

Command Board writes to the **Command Board** output channel (View → Output). It logs what was loaded, every change to a board file, which button ran and any errors. The full command and working folder are only logged at debug level, because commands can contain tokens or passwords. To see them, run **Developer: Set Log Level…** and pick Command Board → Debug.

Error messages have a **Show Log** button that opens the channel.

## Development

```bash
npm install
npm test              # type check, compile and run the unit tests
npm run test:vscode   # smoke test in an isolated VS Code window
npm run package       # builds command-board.vsix
```

`npm run test:vscode` uses the VS Code installed on your machine. Without one, or with `VSCODE_VERSION=1.90.0` (or `stable`, `insiders`), it downloads that version once into `.vscode-test/`. Set `VSCODE_EXECUTABLE` to point at a specific VS Code binary.

Press F5 in VS Code to try the extension in an Extension Development Host with the example folder.

### Continuous integration

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push to `main` and on every pull request:

- **Unit tests** on Linux, macOS and Windows
- **Smoke test in VS Code** on Linux, macOS and Windows with the latest stable VS Code, and on Linux with the oldest supported version (`engines.vscode`). Downloaded VS Code versions are cached.
- **Package**: builds the `.vsix`, checks what's in it and attaches it to the run as `command-board-vsix`
- **Dependency audit**: known vulnerabilities in runtime dependencies fail the build; development dependencies are reported only

[Dependabot](.github/dependabot.yml) opens weekly pull requests for npm packages and GitHub Actions, so every update goes through the same tests. `@types/vscode` is left alone: it has to match `engines.vscode`, so raise both together by hand.

### Releasing

1. Add a section for the new version to [CHANGELOG.md](CHANGELOG.md), for example `## 0.2.0`, and commit it.
2. Bump the version and create the tag:
   ```bash
   npm version minor
   ```
3. Push the commit and the tag:
   ```bash
   git push --follow-tags
   ```

[`.github/workflows/release.yml`](.github/workflows/release.yml) then runs all CI checks, checks that the tag matches `package.json` and that CHANGELOG.md has a section for it, builds `command-board.vsix` with a signed build provenance and creates a GitHub release with that file and the changelog section as release notes. Only plain versions (`vX.Y.Z`) are released.

Releases are immutable: once published, a release and its `.vsix` can't be changed or replaced. Fix a mistake with a new version.

The packaging and publishing tools (`@vscode/vsce`, `ovsx`) are exact versions in `package-lock.json`, so a release never downloads a tool on the fly. In CI, dependencies are installed with `npm ci --ignore-scripts`.

**Publishing to the VS Code Marketplace and Open VSX** is built in but off:

1. Set `publisher` in `package.json` to your Marketplace publisher ID.
2. In the repository settings, create an environment named `marketplace` and add the secret `VSCE_PAT` (Azure DevOps token with Marketplace › Manage) and/or `OVSX_PAT` (Open VSX token). Add required reviewers there if you want to approve each publish.
3. Add the repository variable `PUBLISH_MARKETPLACE` and/or `PUBLISH_OPENVSX` with the value `true`.

## Contributing

Bug reports, ideas and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). Please report security problems privately, as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
