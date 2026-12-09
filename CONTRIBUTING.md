# Contributing to Command Board

Thanks for helping out! Bug reports, ideas and pull requests are all welcome.

## Reporting bugs and ideas

Use the [issue forms](https://github.com/ops-lane/vscode-command-board/issues/new/choose). For security problems, see [SECURITY.md](SECURITY.md) instead.

## Development setup

You need Node.js 22 and VS Code.

```bash
npm install
npm test              # type check, compile and run the unit tests
npm run test:vscode   # smoke test in an isolated VS Code window
npm run package       # builds command-board.vsix
```

Press F5 in VS Code to start an Extension Development Host with the `example` folder.

## Code layout

| File | What it does |
|---|---|
| `src/config.ts` | Reads and edits board files; changes only the parts it touches |
| `src/safety.ts` | Path checks, shell quoting, command fingerprints, the edit queue |
| `src/store.ts` | Loads board files and user settings, watches for changes, writes safely |
| `src/runner.ts` | Runs a button in a terminal, with trust and confirmation checks |
| `src/tree.ts` | The sidebar board, including drag and drop |
| `src/wizard.ts` | The add/edit wizard |
| `src/statusBar.ts` | Status bar buttons |
| `src/log.ts` | The "Command Board" output channel |

`config.ts` and `safety.ts` don't import `vscode`, so they're covered by plain Node unit tests in `test/*.test.js`. Everything that needs VS Code is covered by `test/integration/index.js`.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Make your change, with tests for new behavior or fixed bugs.
3. Add a line under the next version in [CHANGELOG.md](CHANGELOG.md).
4. Run `npm test` and `npm run test:vscode`.
5. Open a pull request. CI runs the tests on Linux, macOS and Windows.

Keep in mind:

- Never write to a board file you couldn't read or parse, and keep comments and unknown properties intact.
- Anything that runs commands from a repository must respect Workspace Trust and the new-or-changed-command prompt.
- Don't log full commands above debug level: they can contain tokens.
- New runtime dependencies end up in every user's install, so please discuss them in an issue first.

By contributing, you agree that your contribution is licensed under the [MIT License](LICENSE).
