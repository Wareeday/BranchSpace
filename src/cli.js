#!/usr/bin/env node
const { project, environment } = require("./spaces");
const { spawn } = require("node:child_process");
const help = `BranchSpace · isolated Git worktrees
  branchspace create BRANCH [--from REF | --existing] [--port 4100]
  branchspace list
  branchspace env BRANCH
  branchspace run BRANCH -- PROGRAM [ARGS...]
  branchspace ports BRANCH [--port 4100]
  branchspace remove BRANCH --yes
  branchspace forget BRANCH --yes
Append --json to any command except run.`;
async function main(args) {
  const cmd = args.shift();
  if (!cmd || cmd === "--help" || cmd === "help") return console.log(help);
  if (
    !["list", "create", "env", "run", "remove", "ports", "forget"].includes(cmd)
  )
    throw Error(help);
  const name = cmd === "list" ? null : args.shift();
  if (cmd !== "list" && !name) throw Error(help);
  const p = await project();
  if (cmd === "run") {
    if (args.shift() !== "--" || !args.length) throw Error(help);
    const r = await p.find(name);
    const child = spawn(args[0], args.slice(1), {
      cwd: r.path,
      env: { ...process.env, ...environment(r) },
      stdio: "inherit",
    });
    child.on("error", (e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
    child.on("exit", (code, signal) => {
      process.exitCode = code ?? (signal === "SIGINT" ? 130 : 1);
    });
    return;
  }
  const { values: o } = require("node:util").parseArgs({
    args,
    options: {
      json: { type: "boolean" },
      ...(["remove", "forget"].includes(cmd)
        ? { yes: { type: "boolean" } }
        : {}),
      ...(["create", "ports"].includes(cmd)
        ? { port: { type: "string" } }
        : {}),
      ...(cmd === "create"
        ? { existing: { type: "boolean" }, from: { type: "string" } }
        : {}),
    },
  });
  if (o.from && o.existing) throw Error("Choose --from or --existing.");
  const port = Number(o.port ?? 4100);
  let data;
  if (cmd === "list") data = await p.list();
  if (cmd === "create") data = await p.create(name, o.from, port, o.existing);
  if (cmd === "ports") data = await p.reassign(name, port);
  if (cmd === "env") data = environment(await p.find(name));
  if (["remove", "forget"].includes(cmd)) {
    if (!o.yes)
      throw Error("Review branchspace list, then pass --yes to confirm.");
    data = await p[cmd](name);
  }
  if (o.json || cmd === "env")
    return console.log(JSON.stringify(data, null, 2));
  if (cmd === "list") {
    if (!data.length)
      return console.log("No spaces yet. Try branchspace create feature/cart");
    for (const r of data)
      console.log(
        r.branch +
          "  " +
          r.state +
          "  " +
          r.port +
          "/" +
          r.api +
          "  +" +
          (r.ahead ?? "?") +
          " commits" +
          (r.busy?.length ? "  busy " + r.busy.join(",") : "") +
          "\n  " +
          r.path,
      );
  } else if (["remove", "forget"].includes(cmd))
    console.log("Released " + name + ". Git branch preserved.");
  else console.log(name + "  " + data.port + "/" + data.api + "\n" + data.path);
}
main(process.argv.slice(2)).catch((e) => {
  console.error("BranchSpace · " + e.message);
  process.exitCode = 1;
});
