# BranchSpace

**Keep your feature running while you fix a bug on another branch.** Create a separate Git worktree, give it a pair of ports and open it in a new VS Code window. Your current edits stay where they are.

[![Tests](https://github.com/Wareeday/BranchSpace/actions/workflows/tests.yml/badge.svg)](https://github.com/Wareeday/BranchSpace/actions/workflows/tests.yml)

```text
$ branchspace list
feature/checkout  dirty  4100/4101  +2 commits  busy 4100
fix/discount      clean  4102/4103  +0 commits
```

## Install

For the CLI, use Node 20+ and Git 2.38+.

```sh
git clone https://github.com/Wareeday/BranchSpace.git
cd BranchSpace
npm link --ignore-scripts
```

For VS Code 1.95+, download the **branchspace** artifact from a successful GitHub Actions run, unzip it and run **Extensions → … → Install from VSIX…**. You can also build the VSIX locally with Node 22+.

```sh
npx --yes @vscode/vsce@3.6.2 package --no-dependencies
```

## A two-branch workflow

In a trusted repository with a commit and a writable parent directory, run the following from your original checkout.

```sh
branchspace create feature/checkout
branchspace create fix/discount --from main
branchspace list
branchspace run feature/checkout -- node server.js
```

In another terminal, run `branchspace run fix/discount -- node server.js`. Your server should read `process.env.PORT`. For tools with explicit port flags, inspect `branchspace env fix/discount` and pass the assigned value yourself. Install dependencies separately in each worktree when needed.

In VS Code, expand **Explorer → BranchSpace**. Use **+** for a new branch or **Use Existing Branch** for a local branch that is not checked out. Click a space for its actions, including a terminal with the ports already set. Refresh after external Git operations. The extension and CLI share state.

## Commands

| Command | Behavior |
| --- | --- |
| `create NAME [--from REF] [--port 5100]` | Start from a commit, tag or branch. Default base is HEAD. |
| `create NAME --existing` | Check out an existing local branch in its own folder. |
| `list --json` | Include paths, state, occupied ports and commits ahead of or behind the original base. |
| `run NAME -- PROGRAM [ARGS...]` | Launch an executable in the worktree, forwarding arguments and its exit code. No shell expansion. |
| `env NAME` | Print PORT, API_PORT, BRANCHSPACE_BRANCH and BRANCHSPACE_ROOT as JSON. |
| `ports NAME [--port 5100]` | Pick another unused pair. Stop servers first and reopen terminals afterwards. |
| `remove NAME --yes` | Remove a clean managed worktree and keep its branch. |
| `forget NAME --yes` | Clear a missing worktree from the registry without touching Git. |

## Boundaries and recovery

- Worktrees share Git objects and refs. Files and dependencies live separately. No automatic installs, changes to .env files, process termination or network requests. Child processes inherit your shell environment. This is not a security sandbox.
- Pairs start at 4100/4101. BranchSpace checks IPv4 loopback availability and avoids pairs assigned in the same repository. A port is only held once your app binds it. Another program could take it first.
- Close other editors before removal. Unsaved buffers in other windows cannot be detected. Removal blocks Git-visible edits, ignored files (including node_modules), untracked files, locks, switched branches and busy ports. No forced removal or branch deletion.
- State is in `branchspace.json` under `git rev-parse --git-common-dir`. Worktrees live in a hidden sibling folder. If an operation is interrupted, inspect `git worktree list` and the registry before removing a stale empty `branchspace.json.lock` directory. Restore the expected branch if a space is marked switched. After a manual move, use Git's worktree repair tools and inspect the registry before continuing.

## Contributing

Run `npm test` to exercise actual Git repositories and local ports. The project has no runtime dependencies. See [CONTRIBUTING.md](CONTRIBUTING.md) for development steps.

Apache-2.0
