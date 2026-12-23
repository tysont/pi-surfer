#!/usr/bin/env node
// ABOUTME: Coordinate labeled Playwright extension approvals across Pi sessions.
// ABOUTME: Keep each agent's browser artifacts and attachment metadata outside projects.
import { execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { script } from "./tabs.mjs";

process.umask(0o077);
const root = join(
  process.env.XDG_STATE_HOME || join(homedir(), ".local/state"),
  "pi-surfer",
);
const configDir = join(
  process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
  "pi-surfer",
);
const config = join(configDir, "config.json");
const lock = join(root, "approval.lock");
const usage =
  'pi-surfer status | setup [chrome|msedge PROFILE [EXECUTABLE]] | attach PROJECT HOST "PURPOSE" | run COMMAND [ARGS...] | tabs single | tabs multiple "REASON" | detach [--keep-tabs]';
// Keep existing Playwright sessions on the user's CLI when available.
const env = { ...process.env };
const installed = env.PATH?.split(delimiter).some((dir) => {
  if (!isAbsolute(dir)) return false;
  try {
    accessSync(join(dir, "playwright-cli"), constants.X_OK);
    return true;
  } catch {
    return false;
  }
});
const executable = installed ? "playwright-cli" : process.execPath;
const prefix = installed
  ? []
  : [fileURLToPath(import.meta.resolve("@playwright/cli/playwright-cli.js"))];
for (const key of Object.keys(env)) {
  if (key.startsWith("PLAYWRIGHT_MCP_") || key.startsWith("PLAYWRIGHT_CLI_"))
    delete env[key];
}

/** @param {{channel:string, profile:string, executablePath?:string}} settings */
function endpoint({ channel, profile, executablePath }) {
  if (
    !["chrome", "msedge"].includes(channel) ||
    typeof profile !== "string" ||
    !profile.trim() ||
    /[\\/\x00-\x1f]/.test(profile) ||
    /^\.{1,2}$/.test(profile)
  ) {
    throw Error(
      "Choose chrome or msedge and a profile directory name, e.g. Default.",
    );
  }
  const url = new URL(`extension://${channel}/${encodeURIComponent(profile)}`);
  if (executablePath) {
    if (!isAbsolute(executablePath))
      throw Error("Expected an absolute browser executable path.");
    accessSync(executablePath, constants.X_OK);
    url.searchParams.set("executablePath", executablePath);
  }
  return url.href;
}

function configuredEndpoint() {
  if (!existsSync(config))
    throw Error("Personal access not configured. Run /surfer setup in Pi.");
  return endpoint(JSON.parse(readFileSync(config, "utf8")));
}

/** @param {string[]} args */
function setup(args) {
  const version = execFileSync(executable, [...prefix, "--version"], {
    env,
    encoding: "utf8",
  });
  if (args.length) {
    const [channel, profile, executablePath] = args;
    const settings = { channel, profile, executablePath };
    endpoint(settings);
    mkdirSync(configDir, { recursive: true });
    writeFileSync(config, JSON.stringify(settings, null, 2) + "\n");
  }
  console.log(
    `playwright-cli ${version.trim()}\n${config}\n${configuredEndpoint()}\nCheck that the Playwright extension is installed in this profile.`,
  );
}

/** @param {string} cwd @param {boolean} all */
function connected(cwd, all) {
  const output = execFileSync(
    executable,
    [...prefix, "list", ...(all ? ["--all"] : []), "--json"],
    { cwd, env, encoding: "utf8" },
  );
  /** @type {{name:string,status:string,attached:boolean}[]} */
  const browsers = JSON.parse(output).browsers;
  return browsers
    .filter((b) => b.attached && b.status === "open")
    .map((b) => b.name);
}

function status() {
  const active = connected(root, true);
  console.log("STATE       SESSION        PROJECT / PURPOSE / HOST / PI ID");
  try {
    const { name, title, pid } = JSON.parse(readFileSync(lock, "utf8"));
    console.log(`pending     ${name}  ${title} (PID ${pid})`);
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== "ENOENT")
      console.log("Approval lock busy or invalid:", lock);
  }
  for (const name of active) {
    const label = join(root, name + ".label");
    const known = /^pi-[0-9a-f]{10}$/.test(name) && existsSync(label);
    const counts = join(root, name, "tabs.json");
    let summary = "(unmanaged)";
    if (known) {
      summary = readFileSync(label, "utf8");
      try {
        const { count, multiple } = JSON.parse(readFileSync(counts, "utf8"));
        summary += ` / managed extra tabs: ${count}${multiple ? " (multiple)" : ""}`;
      } catch {
        summary += " / managed extra tabs: unknown";
      }
    }
    console.log(`connected   ${name.padEnd(14)} ${summary}`);
  }
}

/** @param {string[]} args */
function main([command, ...args]) {
  mkdirSync(root, { recursive: true });
  if (command === "status" && !args.length) return status();
  if (command === "setup" && [0, 2, 3].includes(args.length))
    return setup(args);
  const id = process.env.PI_SESSION_ID || "";
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))
    throw Error("Run from the owning Pi session. " + usage);
  const name = "pi-" + id.slice(-10);
  const cwd = join(root, name);
  const label = join(root, name + ".label");
  mkdirSync(cwd, { recursive: true });
  const session = `-s=${name}`;
  const counts = join(cwd, "tabs.json");
  /** @param {string} action */
  function tabs(action) {
    const result = spawnSync(
      executable,
      [...prefix, session, "--raw", "run-code", script(action)],
      { cwd, env, encoding: "utf8" },
    );
    try {
      const state = JSON.parse(result.stdout);
      if (
        result.status ||
        !Number.isInteger(state.count) ||
        !Number.isInteger(state.select)
      )
        throw Error();
      writeFileSync(counts, JSON.stringify(state));
      if (state.select >= 0) {
        const select = spawnSync(
          executable,
          [...prefix, session, "tab-select", String(state.select)],
          { cwd, env, stdio: "ignore" },
        );
        if (select.status !== 0) throw Error();
        tabs("verify");
        console.error(
          "Switched to the new working tab. Take a fresh snapshot.",
        );
      }
    } catch {
      throw Error(
        "Cannot verify tab ownership or perform tab action. Check status; detach if necessary.",
      );
    }
  }
  if (command === "attach") {
    /** @param {string} reason */
    function invalid(reason) {
      throw Error(
        `Local validation: ${reason} No approval request sent. Correct formatting and retry within the same scope without asking.`,
      );
    }
    if (args.length !== 3)
      invalid(
        'Expected attach PROJECT HOST "PURPOSE". Quote arguments containing spaces.',
      );
    const [project, host, purpose] = args;
    if (!project.trim() || !/^[A-Za-z0-9 ._-]{1,30}$/.test(project))
      invalid(
        "Project must be 1-30 characters: ASCII letters, digits, spaces or ._- only.",
      );
    if (!/^[A-Za-z0-9.-]{1,80}$/.test(host))
      invalid(
        "Use the hostname only (1-80 ASCII letters, digits, dots or hyphens), not a URL.",
      );
    if (purpose.length > 70)
      invalid(
        `Purpose is too long (${purpose.length}/70). Shorten it to 70 characters or fewer.`,
      );
    if (!purpose.trim() || !/^[A-Za-z0-9 .,:()+/_-]+$/.test(purpose))
      invalid(
        "Purpose must be nonblank. Use ASCII letters, digits, spaces or .,:()+/_- only. No secrets.",
      );
    const cdp = configuredEndpoint();
    const title = `${project} / ${purpose} / ${host} / Pi ${id.slice(0, 8)}-${id.slice(-4)}`;
    try {
      writeFileSync(lock, JSON.stringify({ name, title, pid: process.pid }), {
        flag: "wx",
      });
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === "EEXIST")
        throw Error(
          "Approval pending. Check status; do not retry automatically.",
        );
      throw error;
    }
    try {
      if (connected(root, true).includes(name))
        throw Error("Already connected. Reuse only within approved scope.");
      env.PLAYWRIGHT_MCP_CDP_HEADERS =
        "x-playwright-extension-client-name: " + title;
      console.log("Requesting:", title);
      const result = spawnSync(
        executable,
        [...prefix, session, "attach", "--cdp=" + cdp],
        { cwd, env, stdio: "ignore" },
      );
      if (result.status !== 0 || !connected(cwd, false).includes(name))
        throw Error("Attachment failed. Check status and ask before retrying.");
      writeFileSync(label, title);
      rmSync(counts, { force: true });
      try {
        tabs("init");
      } catch (error) {
        const result = spawnSync(executable, [...prefix, session, "detach"], {
          cwd,
          env,
          stdio: "ignore",
        });
        if (result.status === 0) rmSync(label, { force: true });
        throw error;
      }
      console.log("Connected:", name);
    } finally {
      rmSync(lock, { force: true });
    }
    return;
  }
  const detach =
    command === "detach" &&
    (!args.length || (args.length === 1 && args[0] === "--keep-tabs"));
  const mode =
    command === "tabs" &&
    ((args.length === 1 && args[0] === "single") ||
      (args.length === 2 &&
        args[0] === "multiple" &&
        args[1].trim().length > 0));
  if (
    !detach &&
    !mode &&
    (command !== "run" ||
      !/^[a-z][a-z0-9-]*$/.test(args[0] || "") ||
      [
        "open",
        "attach",
        "close",
        "close-all",
        "kill-all",
        "detach",
        "state-save",
        "state-load",
        "run-code",
      ].includes(args[0]) ||
      args.some((a) =>
        /^(-s(?:=|$)|--(?:session|cdp|extension|config|endpoint))/.test(a),
      ))
  )
    throw Error(usage);
  if (!existsSync(label) || !connected(cwd, false).includes(name))
    throw Error(
      "No managed connection for this Pi session. Check status and ask before reconnecting.",
    );
  const busy = join(cwd, "command.lock");
  try {
    writeFileSync(busy, String(process.pid), { flag: "wx" });
  } catch {
    throw Error("Session busy. Do not run browser commands concurrently.");
  }
  try {
    if (mode) return tabs(args[0]);
    if (detach) {
      if (!args.length && existsSync(counts)) {
        try {
          tabs("cleanup");
        } catch {
          console.log("Could not verify cleanup. Some tabs may remain.");
        }
      }
    } else if (args[0] === "tab-new") {
      if (args.length !== 1)
        throw Error(
          'Use tabs multiple "REASON", then run tab-new without arguments and run goto.',
        );
      return tabs("new");
    } else if (args[0] === "tab-close") {
      if (args.length !== 1)
        throw Error("Only the current managed extra tab can be closed.");
      return tabs("close");
    } else if (args[0] === "tab-select") {
      if (args.length !== 2 || !/^\d+$/.test(args[1]))
        throw Error("Expected a managed tab index.");
      return tabs("select:" + args[1]);
    } else if (
      [
        "snapshot",
        "tab-list",
        "screenshot",
        "find",
        "console",
        "requests",
      ].includes(args[0])
    )
      tabs("verify");
    else tabs("before");
    const result = spawnSync(
      executable,
      [...prefix, session, ...(detach ? ["detach"] : args)],
      { cwd, env, stdio: "inherit" },
    );
    if (!detach) tabs("after");
    if (result.status !== 0) throw Error("Playwright command failed.");
    if (detach) {
      rmSync(label);
      rmSync(counts, { force: true });
      console.log("Detached. Session files:", cwd);
    }
  } finally {
    rmSync(busy, { force: true });
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Browser command failed",
  );
  process.exitCode = 1;
}
