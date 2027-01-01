const fs = require("node:fs/promises");
const { join, resolve, basename, dirname } = require("node:path");
const { execFile } = require("node:child_process");
const exec = require("node:util").promisify(execFile);
const net = require("node:net");
const { createHash, randomUUID } = require("node:crypto");

async function git(cwd, ...args) {
  try {
    const { stdout } = await exec("git", args, {
      cwd,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    return stdout.replace(/\r?\n$/, "");
  } catch (e) {
    throw Error(e.stderr?.trim() || e.message);
  }
}
function available(port) {
  return new Promise((ok, fail) => {
    const s = net.createServer();
    s.once("error", (e) =>
      ["EADDRINUSE", "EACCES"].includes(e.code) ? ok(false) : fail(e),
    );
    s.listen(port, "127.0.0.1", () => s.close(() => ok(true)));
  });
}
async function allocate(records, start) {
  if (!Number.isInteger(start) || start < 1024 || start > 65534)
    throw Error("Start port must be between 1024 and 65534.");
  const used = new Set(records.flatMap((r) => [r.port, r.api]));
  for (let p = start; p < Math.min(start + 400, 65535); p += 2) {
    if (
      !used.has(p) &&
      !used.has(p + 1) &&
      (await available(p)) &&
      (await available(p + 1))
    )
      return { port: p, api: p + 1 };
  }
  throw Error("No free pair nearby. Choose a different start port.");
}
function parseTrees(data) {
  return data
    .split("\0\0")
    .filter(Boolean)
    .map((block) => {
      const fields = Object.fromEntries(
        block
          .split("\0")
          .filter(Boolean)
          .map((line) => {
            const i = line.indexOf(" ");
            return i < 0 ? [line, true] : [line.slice(0, i), line.slice(i + 1)];
          }),
      );
      return {
        path: resolve(fields.worktree),
        branch: fields.branch?.replace(/^refs\/heads\//, ""),
        locked: "locked" in fields,
        missing: "prunable" in fields,
      };
    });
}
function environment(row) {
  return {
    PORT: String(row.port),
    API_PORT: String(row.api),
    BRANCHSPACE_BRANCH: row.branch,
    BRANCHSPACE_ROOT: row.path,
  };
}
async function project(cwd = process.cwd()) {
  const common = await fs.realpath(
    await git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"),
  );
  const trees = async () =>
    parseTrees(await git(cwd, "worktree", "list", "--porcelain", "-z"));
  const [main] = await trees();
  const file = join(common, "branchspace.json");
  const lock = file + ".lock";
  const digest = (value) =>
    createHash("sha256").update(value).digest("hex").slice(0, 12);
  const root = join(dirname(main.path), ".branchspace-" + digest(common));
  const target = (name) =>
    join(
      root,
      name.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 50) + "-" + digest(name),
    );
  async function load() {
    let data;
    try {
      data = JSON.parse(await fs.readFile(file, "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return [];
      throw e;
    }
    if (
      !Array.isArray(data) ||
      data.some(
        (r) =>
          typeof r.branch !== "string" ||
          r.path !== target(r.branch) ||
          !Number.isInteger(r.port) ||
          r.port < 1024 ||
          r.port > 65534 ||
          r.api !== r.port + 1,
      )
    )
      throw Error(
        "Invalid BranchSpace registry or relocated repository. Inspect " + file,
      );
    return data;
  }
  async function change(action) {
    try {
      await fs.mkdir(lock);
    } catch (e) {
      if (e.code === "EEXIST")
        throw Error(
          "Repository busy. Retry after the other operation finishes. Lock at " +
            lock,
        );
      throw e;
    }
    try {
      const records = await load();
      const result = await action(records);
      const tmp = file + "." + randomUUID();
      await fs.writeFile(tmp, JSON.stringify(records, null, 2) + "\n", {
        flag: "wx",
        mode: 0o600,
      });
      await fs.rename(tmp, file);
      return result;
    } finally {
      await fs.rmdir(lock);
    }
  }
  async function inspect(r, all) {
    const tree = all.find((t) => t.path === r.path);
    if (!tree || tree.missing) return { ...r, state: "missing" };
    if (tree.branch !== r.branch) return { ...r, state: "switched" };
    if ((await fs.realpath(r.path)) !== r.path)
      throw Error("Unexpected workspace path.");
    const status = await git(
      r.path,
      "status",
      "--porcelain=v1",
      "--untracked-files=normal",
      "--ignore-submodules=none",
    );
    const counts = (
      await git(
        r.path,
        "rev-list",
        "--left-right",
        "--count",
        r.base + "...HEAD",
      )
    )
      .split(/\s+/)
      .map(Number);
    const free = await Promise.all([available(r.port), available(r.api)]);
    return {
      ...r,
      state: tree.locked ? "locked" : status ? "dirty" : "clean",
      changes: status ? status.split("\n").length : 0,
      behind: counts[0],
      ahead: counts[1],
      busy: free.map((f, i) => (f ? null : [r.port, r.api][i])).filter(Boolean),
    };
  }
  const list = async () => {
    const all = await trees(),
      rows = [];
    for (const r of await load()) rows.push(await inspect(r, all));
    return rows;
  };
  function get(records, name) {
    const r = records.find((r) => r.branch === name);
    if (!r) throw Error("Unknown space. Run branchspace list.");
    return r;
  }
  async function live(records, name) {
    const r = await inspect(get(records, name), await trees());
    if (["switched", "missing"].includes(r.state))
      throw Error("Worktree " + r.state + ". Check git worktree list.");
    return r;
  }
  function create(name, base = "HEAD", start = 4100, existing = false) {
    return change(async (records) => {
      if (
        !name ||
        name.startsWith("-") ||
        name === "HEAD" ||
        name.includes("@" + "{")
      )
        throw Error("Enter a valid local branch name.");
      await git(cwd, "check-ref-format", "refs/heads/" + name);
      if (records.some((r) => r.branch === name))
        throw Error("Space already exists.");
      const sha = await git(
        cwd,
        "rev-parse",
        "--verify",
        "--end-of-options",
        (existing ? "refs/heads/" + name : base) + "^{commit}",
      );
      const ports = await allocate(records, start);
      await fs.mkdir(root, { recursive: true, mode: 0o700 });
      if ((await fs.realpath(root)) !== root)
        throw Error("Refusing a symbolic link at the space root.");
      const path = target(name);
      if ((await fs.readdir(root)).includes(basename(path)))
        throw Error("Space directory exists.");
      const row = { branch: name, path, base: sha, ...ports };
      await git(
        cwd,
        "worktree",
        "add",
        ...(existing ? ["--", path, name] : ["-b", name, "--", path, sha]),
      );
      records.push(row);
      return row;
    });
  }
  function reassign(name, start = 4100) {
    return change(async (records) => {
      await live(records, name);
      return Object.assign(get(records, name), await allocate(records, start));
    });
  }
  function remove(name) {
    return change(async (records) => {
      const row = await live(records, name);
      if (row.state !== "clean" || row.busy.length)
        throw Error(
          "Stop services, unlock and save or commit all files before removal.",
        );
      if (
        await git(
          row.path,
          "status",
          "--porcelain",
          "--ignored",
          "--untracked-files=all",
          "--ignore-submodules=none",
        )
      )
        throw Error(
          "Ignored or local files present. Move or remove them yourself first.",
        );
      const here = await fs.realpath(cwd);
      if (
        here === row.path ||
        here.startsWith(row.path + require("node:path").sep)
      )
        throw Error("Remove this space from a different checkout.");
      await git(cwd, "worktree", "remove", "--", row.path);
      records.splice(
        records.findIndex((r) => r.branch === name),
        1,
      );
      return row;
    });
  }
  function forget(name) {
    return change(async (records) => {
      const r = get(records, name);
      if ((await inspect(r, await trees())).state !== "missing")
        throw Error("Only missing spaces can be forgotten.");
      records.splice(records.indexOf(r), 1);
      return r;
    });
  }
  return {
    create,
    list,
    remove,
    forget,
    reassign,
    find: async (name) => live(await load(), name),
    root,
  };
}
module.exports = { project, environment, allocate, parseTrees };
