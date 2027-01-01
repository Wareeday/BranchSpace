const v = require("vscode");
const { project, environment } = require("./spaces");
function activate(context) {
  const { window, workspace, commands } = v;
  const events = new v.EventEmitter();
  let rows = [],
    timer,
    version = 0;
  const view = window.createTreeView("branchspace.spaces", {
    treeDataProvider: {
      getTreeItem: (item) => item,
      getChildren: () => rows,
      onDidChangeTreeData: events.event,
    },
  });
  async function refresh() {
    const seq = ++version,
      items = [],
      notes = [],
      seen = new Set();
    for (const folder of workspace.workspaceFolders || []) {
      try {
        const p = await project(folder.uri.fsPath);
        if (seen.has(p.root)) continue;
        seen.add(p.root);
        for (const r of await p.list()) {
          const item = new v.TreeItem(r.branch);
          item.row = r;
          item.project = p;
          item.description =
            `${r.port} / ${r.api} · ${r.state}` +
            (r.busy?.length ? " · busy" : "");
          item.detail = r.path;
          item.tooltip = [
            r.path,
            "Web " + r.port + " · API " + r.api,
            "Changes " +
              (r.changes ?? "—") +
              " · Commits since creation " +
              (r.ahead ?? "—"),
            r.busy?.length ? "Ports in use " + r.busy.join(", ") : "",
          ]
            .join("\n")
            .trim();
          item.iconPath = new v.ThemeIcon(
            r.state === "clean"
              ? "git-branch"
              : r.state === "dirty"
                ? "edit"
                : "warning",
          );
          item.contextValue =
            r.state === "missing"
              ? "missing"
              : r.state === "switched"
                ? "switched"
                : "space";
          item.command = {
            command: "branchspace.actions",
            title: "Manage space",
            arguments: [item],
          };
          items.push(item);
        }
      } catch (e) {
        notes.push(folder.name + " · " + e.message);
      }
    }
    if (seq !== version) return;
    rows = items;
    view.message =
      notes.join("\n") ||
      (!rows.length
        ? "Create a space with + to work on another branch."
        : undefined);
    events.fire();
    return rows.length;
  }
  const actions = {
    create: "Create Space",
    attach: "Use Existing Branch",
    refresh: "Refresh",
    open: "Open in New Window",
    terminal: "Open Terminal with Ports",
    ports: "Assign New Ports",
    copy: "Copy Folder Path",
    remove: "Remove Clean Worktree",
    forget: "Forget Missing Space",
    actions: "Manage Space",
  };
  async function act(id, item) {
    if (id === "refresh") return refresh();
    if (["create", "attach"].includes(id)) {
      const folder =
        workspace.workspaceFolders?.length === 1
          ? workspace.workspaceFolders[0]
          : await window.showWorkspaceFolderPick();
      if (!folder) return;
      const p = await project(folder.uri.fsPath);
      const name = await window.showInputBox({
        title: actions[id],
        prompt: id === "attach" ? "Existing local branch" : "New branch name",
      });
      if (!name) return;
      const base =
        id === "attach"
          ? "HEAD"
          : await window.showInputBox({
              prompt: "Start from a commit or branch",
              value: "HEAD",
            });
      if (!base) return;
      const r = await p.create(name, base, 4100, id === "attach");
      await refresh();
      if (
        (await window.showInformationMessage(
          `${name} is ready on ports ${r.port} and ${r.api}.`,
          "Open",
        )) === "Open"
      )
        return commands.executeCommand(
          "vscode.openFolder",
          v.Uri.file(r.path),
          true,
        );
      return;
    }
    await refresh();
    const selected = item
      ? rows.find((i) => i.row.path === item.row.path)
      : await window.showQuickPick(rows, {
          title: "BranchSpace · " + actions[id],
        });
    if (!selected) return;
    const { row: r, project: p } = selected;
    const allowed =
      r.state === "missing"
        ? ["forget"]
        : r.state === "switched"
          ? ["copy"]
          : ["open", "terminal", "copy", "ports", "remove"];
    if (id === "actions") {
      const choice = await window.showQuickPick(
        allowed.map((k) => ({ label: actions[k], key: k })),
        { title: r.branch },
      );
      if (choice) return act(choice.key, selected);
      return;
    }
    if (!allowed.includes(id))
      throw Error("This action is unavailable for a " + r.state + " worktree.");
    if (id === "open")
      return commands.executeCommand(
        "vscode.openFolder",
        v.Uri.file(r.path),
        true,
      );
    if (id === "copy") return v.env.clipboard.writeText(r.path);
    if (id === "terminal") {
      window
        .createTerminal({
          name: r.branch + " · " + r.port,
          cwd: r.path,
          env: environment(r),
        })
        .show();
      return;
    }
    if (
      id === "remove" &&
      workspace.textDocuments.some(
        (doc) =>
          doc.isDirty &&
          doc.uri.scheme === "file" &&
          doc.uri.fsPath.startsWith(r.path + require("node:path").sep),
      )
    )
      throw Error("Save unsaved editors before removal.");
    const prompt =
      id === "ports"
        ? "Stop services first. Existing terminals keep their old ports."
        : id === "remove"
          ? "Close other editors first. The Git branch will be kept."
          : "Only the registry entry will be cleared.";
    if (
      (await window.showWarningMessage(
        actions[id] + " · " + r.branch + "?",
        { modal: true, detail: r.path + "\n" + prompt },
        "Continue",
      )) !== "Continue"
    )
      return;
    if (id === "ports") await p.reassign(r.branch);
    else await p[id](r.branch);
    await refresh();
  }
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 600);
  };
  context.subscriptions.push(
    events,
    view,
    workspace.onDidSaveTextDocument(schedule),
    workspace.onDidChangeWorkspaceFolders(schedule),
    window.onDidChangeWindowState((e) => {
      if (e.focused) schedule();
    }),
    view.onDidChangeVisibility((e) => {
      if (e.visible) schedule();
    }),
    {
      dispose() {
        clearTimeout(timer);
        version++;
      },
    },
  );
  for (const id of Object.keys(actions))
    context.subscriptions.push(
      commands.registerCommand("branchspace." + id, (item) =>
        act(id, item).catch((e) => {
          window.showErrorMessage(e.message);
        }),
      ),
    );
  return refresh().then(() => ({ items: () => rows.map((i) => i.row) }));
}
module.exports = { activate };
