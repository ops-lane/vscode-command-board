# Security policy

Command Board runs commands on your machine, so we take security reports seriously.

## Reporting a vulnerability

**Please don't open a public issue for security problems.**

Report it privately through GitHub instead: go to the [Security tab](https://github.com/ops-lane/vscode-command-board/security) of this repository and choose **Report a vulnerability**. Only the maintainers can see the report.

Please include:

- what an attacker can do, and what they need for it (for example a crafted `command-board.json` in a repository you open)
- steps to reproduce, and the Command Board and VS Code versions
- any ideas for a fix

You'll get a first answer within a week. We'll keep you posted while we work on a fix, and credit you in the release notes if you like.

## Supported versions

Security fixes go into the latest release. Please update before reporting.

## Scope

In scope, for example:

- a button from a repository running without Workspace Trust, or without the new-or-changed-command prompt
- variable values (file names, selected text) that can add shell commands
- Command Board reading or writing files outside the workspace folder, or overwriting data in a board file

Out of scope: commands that you added to a board yourself and then ran. Command Board runs what is on the board; that is what it is for.
