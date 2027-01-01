# Contributing to BranchSpace

Use Node 22+ and Git 2.38+. Run `npm test`. Open this folder in VS Code and press F5 to test the Explorer view in a separate window.

- `src/spaces.js` handles Git, the shared registry and port probes.
- `src/cli.js` handles flags, child processes and machine-readable output.
- `src/extension.js` handles worktree actions in VS Code.

For a first contribution, add a test for your Git platform, a new port conflict case or a clearer recovery message. Include a small reproduction and test. Use disposable repositories. Keep user data and local paths out of bug reports. Never force removal, evaluate repository code automatically or copy secrets between worktrees.
