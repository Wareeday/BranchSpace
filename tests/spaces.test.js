const test = require("node:test");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { project, environment, allocate, parseTrees } = require("../src/spaces");
async function fixture(t) {
  const dir = fs.realpathSync(
    fs.mkdtempSync(join(require("node:os").tmpdir(), "branch space ")),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, "code");
  fs.mkdirSync(cwd);
  const run = (program, ...args) =>
    execFileSync(program, args, {
      cwd,
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  const git = (...args) => run("git", ...args);
  git("init", "-b", "main");
  fs.writeFileSync(join(cwd, ".gitignore"), ".env\n");
  fs.writeFileSync(join(cwd, "hello"), "one");
  git("add", ".");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "-m",
    "initial",
  );
  return {
    git,
    cwd,
    p: await project(cwd),
    cli: (...args) =>
      run(process.execPath, join(__dirname, "../src/cli.js"), ...args),
  };
}
test("independent files, shared registry, unique ports", async (t) => {
  const { cwd, p } = await fixture(t);
  fs.writeFileSync(join(cwd, "hello"), "dirty");
  const a = await p.create("feature/cart"),
    b = await p.create("feature-cart");
  assert.notEqual(a.path, b.path);
  assert.equal(fs.readFileSync(join(a.path, "hello"), "utf8"), "one");
  assert.equal(new Set([a.port, a.api, b.port, b.api]).size, 4);
  assert.equal((await (await project(a.path)).list()).length, 2);
  assert.equal(environment(a).BRANCHSPACE_BRANCH, "feature/cart");
});
test("ignored files and edits block removal, branches survive cleanup", async (t) => {
  const { git, p } = await fixture(t);
  const r = await p.create("test");
  for (const name of ["untracked", ".env"]) {
    const f = join(r.path, name);
    fs.writeFileSync(f, "example");
    await assert.rejects(p.remove("test"));
    assert.ok(fs.existsSync(f));
    fs.unlinkSync(f);
  }
  const hello = join(r.path, "hello");
  fs.writeFileSync(hello, "two");
  assert.equal((await p.find("test")).state, "dirty");
  await assert.rejects(p.remove("test"));
  fs.writeFileSync(hello, "one");
  await p.remove("test");
  assert.equal(git("rev-parse", "test"), git("rev-parse", "main"));
  assert.deepEqual(await p.list(), []);
});
test("existing branch, locked and switched states", async (t) => {
  const { git, p } = await fixture(t);
  git("branch", "saved");
  const r = await p.create("saved", "HEAD", 4100, true);
  git("worktree", "lock", r.path);
  await assert.rejects(p.remove("saved"));
  git("worktree", "unlock", r.path);
  git("-C", r.path, "switch", "-c", "other");
  assert.equal((await p.list())[0].state, "switched");
  await assert.rejects(p.remove("saved"));
  await assert.rejects(p.forget("saved"));
});
test("invalid names, references and duplicate spaces", async (t) => {
  const { p } = await fixture(t);
  for (const name of ["../secret", "-D", "bad branch", "main"])
    await assert.rejects(p.create(name));
  await assert.rejects(p.create("topic", "missing"));
  await p.create("topic");
  await assert.rejects(p.create("topic"));
  assert.equal((await p.list()).length, 1);
});
test("manual removal can be reconciled", async (t) => {
  const { git, p } = await fixture(t);
  const r = await p.create("manual");
  git("worktree", "remove", r.path);
  assert.equal((await p.list())[0].state, "missing");
  await p.forget("manual");
  assert.deepEqual(await p.list(), []);
});
test("port probe skips actual listeners and invalid ranges", async (t) => {
  const server = require("node:net").createServer();
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => server.close());
  const { port } = server.address();
  assert.notEqual((await allocate([], port)).port, port);
  await assert.rejects(allocate([], 65535));
});
test("CLI run passes args literally, uses assigned working directory and forwards failures", async (t) => {
  const { cli } = await fixture(t);
  const r = JSON.parse(cli("create", "demo", "--json"));
  const result = JSON.parse(
    cli(
      "run",
      "demo",
      "--",
      process.execPath,
      "-e",
      "console.log(JSON.stringify([process.cwd(), process.env.PORT,process.env.API_PORT,process.argv[1]]))",
      "a & b",
    ),
  );
  assert.deepEqual(result, [r.path, String(r.port), String(r.api), "a & b"]);
  assert.throws(
    () => cli("run", "demo", "--", process.execPath, "-e", "process.exit(7)"),
    (e) => e.status === 7,
  );
  assert.throws(() => cli("remove", "demo"));
  assert.notEqual(JSON.parse(cli("ports", "demo", "--json")).port, r.port);
  cli("remove", "demo", "--yes");
});
test("NUL records preserve spaces and optional flags", () => {
  const [item] = parseTrees(
    "worktree /a b\0HEAD xyz\0branch refs/heads/demo\0locked\0\0",
  );
  assert.ok(item.locked);
  assert.equal(item.branch, "demo");
});
test("competing creates do not overwrite registry", async (t) => {
  const { p } = await fixture(t);
  const results = await Promise.allSettled([p.create("a"), p.create("b")]);
  assert.equal(
    (await p.list()).length,
    results.filter((r) => r.status === "fulfilled").length,
  );
  assert.ok((await p.list()).length >= 1);
});
