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
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { script } from "./tabs.mjs";
import { acquire, inspect } from "./locks.mjs";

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
  'pi-surfer status | setup [chrome|msedge PROFILE [EXECUTABLE]] | attach PROJECT HOST "PURPOSE" [--reconnect] [--recover-approval] | run COMMAND [ARGS...] | tabs single | tabs multiple "REASON" | detach [--keep-tabs]';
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

/** @param {string} cwd */
function lostTab(cwd) {
  try {
    const reason = readFileSync(join(cwd, "tab-lost"), "utf8");
    return ["closed", "detached", "crashed", "ownership"].includes(reason)
      ? reason === "closed"
        ? "detached"
        : reason
      : "unknown";
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") return;
    throw error;
  }
}

/** Never print raw Playwright errors: they can include relay URLs and profile paths.
 * @param {string} output */
function attachmentFailure(output) {
  if (/did not connect within|timed? ?out|timeout/i.test(output))
    return "Connection timed out waiting for the extension or approval.";
  if (/reject|denied|declined|cancelled/i.test(output))
    return "Connection declined or cancelled.";
  if (/extension not found|update the extension|newer extension/i.test(output))
    return "Check the Playwright extension installation and version.";
  if (/failed to start the browser|ENOENT/i.test(output))
    return "Browser launch failed. Check /surfer setup.";
  if (/disconnected|closed|ECONNRESET/i.test(output))
    return "Relay connection closed.";
  return "Playwright did not establish a usable connection.";
}

function status() {
  const active = connected(root, true);
  console.log("STATE       SESSION        PROJECT / PURPOSE / HOST / PI ID");
  const approval = inspect(lock);
  if (approval) {
    const state = approval.state === "busy" ? "pending" : approval.state;
    console.log(
      `${state.padEnd(12)}${approval.name ?? "unknown"}  ${approval.title ?? ""} (approval PID ${approval.pid ?? "unknown"})`,
    );
  }
  const labeled = readdirSync(root)
    .filter((file) => /^pi-[0-9a-f]{10}\.label$/.test(file))
    .map((file) => file.slice(0, -6));
  for (const name of new Set([...active, ...labeled])) {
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
    const lost = known && lostTab(join(root, name));
    const command = known && inspect(join(root, name, "command.lock"));
    if (command)
      summary += ` / command ${command.state} (PID ${command.pid ?? "unknown"})`;
    const interrupted = known && existsSync(join(root, name, "interrupted"));
    const state = !active.includes(name)
      ? "disconnected"
      : lost
        ? lost === "detached"
          ? "target lost"
          : "tab lost"
        : command
          ? command.state
          : interrupted
            ? "interrupted"
            : "connected";
    if (lost && active.includes(name)) summary += ` / ${lost}`;
    console.log(`${state.padEnd(12)} ${name.padEnd(14)} ${summary}`);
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
  const busy = join(cwd, "command.lock");
  const counts = join(cwd, "tabs.json");
  const marker = join(cwd, "tab-lost");
  const interrupted = join(cwd, "interrupted");
  const snapshot = command === "run" && args[0] === "snapshot";
  function checkTab() {
    const reason = lostTab(cwd);
    if (reason === "detached")
      throw Error(
        "Automation target detached; the browser tab may still be open. Check status again shortly. If restored, take a fresh snapshot. Ask before reconnecting; never replay the last action.",
      );
    if (reason)
      throw Error(
        `Tab lost (${reason}). Stop browser commands. Ask before reconnecting; do not retry or replay the last action.`,
      );
    if (command !== "detach" && !snapshot && existsSync(interrupted))
      throw Error(
        "Command interrupted. Take a fresh snapshot before continuing. Do not replay the action or close browser tabs.",
      );
  }
  /** @param {string} action */
  function tabs(action) {
    checkTab();
    const result = spawnSync(
      executable,
      [...prefix, session, "--raw", "run-code", script(action)],
      { cwd, env, encoding: "utf8" },
    );
    checkTab();
    let state;
    try {
      state = JSON.parse(result.stdout);
    } catch {
      // Playwright may return a text error instead of the tracking result.
    }
    if (state?.lost === "ownership" || state?.lost === "closed") {
      writeFileSync(marker, state.lost);
      checkTab();
    }
    if (
      result.status ||
      !Number.isInteger(state?.count) ||
      !Number.isInteger(state?.select)
    )
      throw Error(
        "Cannot verify tab ownership or perform tab action. Check status; do not replay the action.",
      );
    writeFileSync(counts, JSON.stringify(state));
    if (state.select < 0) return;
    const select = spawnSync(
      executable,
      [...prefix, session, "tab-select", String(state.select)],
      { cwd, env, stdio: "ignore" },
    );
    if (select.status !== 0) throw Error("Tab selection failed. Check status.");
    tabs("verify");
    if (state.recovered) {
      const message =
        "Restored the approved tab. Take a fresh snapshot; do not replay the action.";
      if (action !== "snapshot") throw Error(message);
      console.error("Restored the approved tab.");
    } else
      console.error("Switched to the new working tab. Take a fresh snapshot.");
  }
  if (command === "attach") {
    /** @param {string} reason */
    function invalid(reason) {
      throw Error(
        `Local validation: ${reason} No approval request sent. Correct formatting and retry within the same scope without asking.`,
      );
    }
    const flags = args.slice(3);
    const confirmed = flags.includes("--recover-approval");
    const reconnect = flags.includes("--reconnect");
    if (args.length !== 3 + Number(confirmed) + Number(reconnect))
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
    acquire(lock, { name, title, confirmed });
    let locked = false;
    try {
      acquire(busy);
      locked = true;
      if (connected(root, true).includes(name)) {
        if (!lostTab(cwd))
          throw Error("Already connected. Reuse only within approved scope.");
        if (!reconnect)
          throw Error(
            "Target lost. Recheck status; after user authorization repeat attach with --reconnect.",
          );
        if (
          !existsSync(label) ||
          !connected(cwd, false).includes(name) ||
          !lostTab(cwd)
        )
          throw Error(
            "Connection changed or unmanaged. Check status before continuing.",
          );
        // Never probe or clean up pages on a lost target: Playwright can create a blank tab.
        const result = spawnSync(executable, [...prefix, session, "detach"], {
          cwd,
          env,
          stdio: "ignore",
        });
        if (result.status !== 0 || connected(root, true).includes(name))
          throw Error(
            "Could not detach the lost session. No approval request sent. Check status.",
          );
        rmSync(label, { force: true });
        rmSync(counts, { force: true });
      }
      rmSync(marker, { force: true });
      rmSync(interrupted, { force: true });
      env.PLAYWRIGHT_MCP_CDP_TIMEOUT = "90000";
      env.PLAYWRIGHT_MCP_INIT_PAGE = fileURLToPath(
        new URL("./watch.cjs", import.meta.url),
      );
      env.PLAYWRIGHT_MCP_CDP_HEADERS =
        "x-playwright-extension-client-name: " + title;
      console.log("Requesting:", title);
      const result = spawnSync(
        executable,
        [...prefix, session, "attach", "--cdp=" + cdp],
        { cwd, env, encoding: "utf8" },
      );
      if (result.status !== 0 || !connected(cwd, false).includes(name))
        throw Error(
          `Attachment failed. ${attachmentFailure(`${result.stderr}\n${result.stdout}`)} Check status and ask before retrying.`,
        );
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
      if (locked) rmSync(busy, { force: true });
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
  acquire(busy);
  try {
    const prior =
      snapshot && existsSync(interrupted)
        ? readFileSync(interrupted, "utf8")
        : undefined;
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
      tabs(args[0] === "snapshot" ? "snapshot" : "verify");
    else tabs("before");
    if (!detach) checkTab();
    const result = spawnSync(
      executable,
      [...prefix, session, ...(detach ? ["detach"] : args)],
      { cwd, env, stdio: "inherit" },
    );
    if (!detach) tabs("after");
    if (result.status !== 0) throw Error("Playwright command failed.");
    if (
      snapshot &&
      existsSync(interrupted) &&
      readFileSync(interrupted, "utf8") !== prior
    )
      throw Error(
        "Target restored during snapshot. Take a fresh snapshot before continuing.",
      );
    if (detach || prior !== undefined) rmSync(interrupted, { force: true });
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
