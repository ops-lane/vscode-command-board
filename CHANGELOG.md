# Changelog

## 0.1.0

- First version: board in the sidebar, status bar buttons, wizard to add and edit buttons and groups, drag and drop, personal buttons, and `.vscode/command-board.json` in the repository.
- Asks before running a repository button whose command is new or has changed.
- Quotes variable values that contain shell characters; `${selectedText}` is always quoted.
- Never writes to a board file it can't read, that has errors or that has unsaved changes; edits run one at a time.
- `commandBoard.configFile` must stay inside the workspace folder and is ignored in untrusted workspaces.
- Clear message when a button's working folder doesn't exist.
- Logging in the "Command Board" output channel, with a "Show Log" button on errors.
