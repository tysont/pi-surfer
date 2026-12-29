// ABOUTME: Exercise the packaged CLI against an isolated Playwright test double.
// ABOUTME: Verify Pi command wiring and scoped approval handling without browser access.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import surfer from "../src/extension.ts";

const cli = fileURLToPath(new URL("../bin/pi-surfer.mjs", import.meta.url));
const title = "Example / Check filters / example.org / Pi 12345678-9abc";
const attach = ["attach", "Example", "example.org", "Check filters"];

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "pi-surfer-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = {
    ...process.env,
    PATH: dir + ":" + process.env.PATH,
    XDG_STATE_HOME: dir,
    XDG_CONFIG_HOME: dir,
    PI_SESSION_ID: "12345678-1234-1234-1234-123456789abc",
    PLAYWRIGHT_MCP_EXTENSION_TOKEN: "unused",
    PLAYWRIGHT_MCP_IDLE_TIMEOUT: "100",
  };
  writeFileSync(
    join(dir, "playwright-cli"),
    `#!/usr/bin/env node
const fs = require('node:fs');
const env = process.env;
const state = env.XDG_STATE_HOME + '/session';
const args = process.argv.slice(2);
if (args[0] === '--version') console.log('test');
else if (args[0] === 'list') console.log(JSON.stringify({browsers: fs.existsSync(state) ? [JSON.parse(fs.readFileSync(state))] : []}));
else if (args[1] === 'attach') {
  if (env.FAIL) {console.error('Playwright extension did not connect within 90s after opening the connect page. private-relay-details'); process.exit(1);}
  if (env.PLAYWRIGHT_MCP_CDP_TIMEOUT !== '90000' || env.PLAYWRIGHT_MCP_EXTENSION_TOKEN || env.PLAYWRIGHT_MCP_IDLE_TIMEOUT) process.exit(1);
  if (!env.PLAYWRIGHT_MCP_INIT_PAGE?.endsWith('/watch.cjs')) process.exit(3);
  if (!fs.existsSync(env.XDG_STATE_HOME + '/pi-surfer/approval.lock')) process.exit(2);
  fs.writeFileSync(state, JSON.stringify({name:args[0].slice(3), attached:true, status:'open', args, header:env.PLAYWRIGHT_MCP_CDP_HEADERS}));
} else if (args[1] === 'detach') fs.unlinkSync(state);
else if (args[2] === 'run-code') {
  fs.appendFileSync(env.XDG_STATE_HOME + '/probes', 'probe ');
  if (env.NO_TRACKING) process.exit(1);
  if (env.LOST) { console.log(JSON.stringify({lost:'ownership'})); process.exit(0); }
  if (env.RECOVER && !args[3].endsWith(',"verify")')) {
    console.log(JSON.stringify({count:0, multiple:false, select:0, recovered:true})); process.exit(0);
  }
  console.log(JSON.stringify({count:0, multiple:false, select:-1}));
} else {
  if (env.RESTORE_DURING_SNAPSHOT && args[1] === 'snapshot') fs.writeFileSync('interrupted', 'new-generation');
  console.log(args.join(' '));
}`,
    { mode: 0o700 },
  );
  function run(...args) {
    return spawnSync(process.execPath, [cli, ...args], {
      env,
      encoding: "utf8",
    });
  }
  return { dir, run, env };
}

test("opt-in setup, labeled persistent attachment, reuse and detach", (t) => {
  const { dir, env, run } = fixture(t);
  assert.match(run(...attach).stderr, /not configured/);
  assert.equal(run("setup", "chrome", "../other").status, 1);
  assert.equal(run("setup", "chrome", "Profile 1", process.execPath).status, 0);
  assert.equal(run(...attach).status, 0);
  const { args, header } = JSON.parse(readFileSync(join(dir, "session")));
  assert.equal(header, "x-playwright-extension-client-name: " + title);
  assert.deepEqual(args.slice(0, 2), ["-s=pi-3456789abc", "attach"]);
  assert.equal(args.length, 3);
  const url = new URL(args[2].slice("--cdp=".length));
  assert.equal(url.pathname, "/Profile%201");
  assert.equal(url.searchParams.get("executablePath"), process.execPath);
  const status = run("status").stdout;
  assert.ok(status.includes(title));
  assert.match(status, /managed extra tabs: 0/);
  assert.match(run(...attach).stderr, /Already connected/);
  assert.match(run("run", "snapshot").stdout, /-s=pi-3456789abc snapshot/);
  for (const cmd of [
    ["close"],
    ["attach"],
    ["snapshot", "--session=other"],
    ["state-save"],
    ["run-code", "page=>page.close()"],
    ["tab-close", "0"],
    ["tab-new", "https://example.org"],
  ]) {
    assert.equal(run("run", ...cmd).status, 1);
  }
  const owner = env.PI_SESSION_ID;
  env.PI_SESSION_ID = owner.slice(0, -1) + "f";
  assert.equal(run("detach").status, 1);
  env.PI_SESSION_ID = owner;
  assert.equal(run("detach").status, 0);
  assert.equal(run("run", "snapshot").status, 1);
});

test("local label errors allow same-scope correction before approval", (t) => {
  const { dir, run } = fixture(t);
  assert.equal(run("setup", "chrome", "Default").status, 0);
  for (const [args, reason] of [
    [attach.slice(1, 3), /Expected attach/],
    [[" ", "example.org", "Inspect"], /Project/],
    [["Example", "example.org/path", "Inspect"], /hostname only/],
    [["Example", "example.org", "Inspect — filters"], /Purpose.*ASCII/],
    [["Example", "example.org", "x".repeat(71)], /Purpose.*71\/70/],
  ]) {
    const result = run("attach", ...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
    assert.match(
      result.stderr,
      /No approval request sent.*same scope without asking/,
    );
    assert.doesNotMatch(result.stdout, /Requesting:/);
    assert.equal(existsSync(join(dir, "session")), false);
  }
  assert.equal(
    run("attach", "Example", "example.org", "x".repeat(70)).status,
    0,
  );
});

test("pending request blocks competitors; rejection releases lock without retry", (t) => {
  const { dir, env, run } = fixture(t);
  assert.equal(run("setup", "chrome", "Default").status, 0);
  const lock = join(dir, "pi-surfer/approval.lock");
  writeFileSync(
    lock,
    JSON.stringify({ name: "other", title, pid: process.pid }),
  );
  assert.match(run("status").stdout, /pending +other/);
  assert.match(run(...attach).stderr, /Approval pending/);
  rmSync(lock);
  env.FAIL = "1";
  const failed = run(...attach);
  assert.match(failed.stderr, /timed out.*ask before retrying/);
  assert.doesNotMatch(failed.stderr + failed.stdout, /private-relay-details/);
  assert.equal(existsSync(lock), false);
  assert.equal(existsSync(join(dir, "session")), false);
});

test("a killed command requires a snapshot, but never blocks detach", (t) => {
  const { dir, run } = fixture(t);
  assert.equal(run("setup", "chrome", "Default").status, 0);
  assert.equal(run(...attach).status, 0);
  const lock = join(dir, "pi-surfer/pi-3456789abc/command.lock");
  writeFileSync(lock, String(process.pid));
  assert.match(run("status").stdout, /busy +pi-/);
  assert.match(run("detach").stderr, /Session busy/);
  assert.equal(readFileSync(lock, "utf8"), String(process.pid));
  writeFileSync(lock, "invalid");
  assert.match(run("run", "snapshot").stderr, /Invalid lock/);
  const killed = spawnSync(process.execPath, [
    "-e",
    `require('fs').writeFileSync(process.argv[1],String(process.pid)); process.kill(process.pid,'SIGKILL')`,
    lock,
  ]);
  assert.equal(killed.signal, "SIGKILL");
  assert.match(run("status").stdout, /abandoned +pi-/);
  for (let i = 0; i < 2; i++)
    assert.match(run("run", "click", "e1").stderr, /fresh snapshot/);
  assert.equal(readFileSync(join(dir, "probes"), "utf8"), "probe ");
  assert.match(run("status").stdout, /interrupted +pi-/);
  assert.equal(run("run", "snapshot").status, 0);
  assert.match(run("status").stdout, /connected +pi-/);
  writeFileSync(lock, String(killed.pid));
  assert.equal(run("detach").status, 0);
  assert.equal(existsSync(lock), false);
});

test("abandoned approval requires confirmation and live approvals cannot be overridden", (t) => {
  const { dir, run } = fixture(t);
  assert.equal(run("setup", "chrome", "Default").status, 0);
  const lock = join(dir, "pi-surfer/approval.lock");
  const retry = [...attach, "--recover-approval"];
  writeFileSync(
    lock,
    JSON.stringify({ name: "other", title, pid: process.pid }),
  );
  assert.match(run(...retry).stderr, /Approval pending/);
  const { pid } = spawnSync(process.execPath, ["-e", ""]);
  writeFileSync(lock, JSON.stringify({ name: "other", title, pid }));
  assert.match(run("status").stdout, /abandoned +other/);
  assert.match(run(...attach).stderr, /Approval interrupted/);
  assert.equal(existsSync(join(dir, "session")), false);
  assert.equal(run(...retry).status, 0);
  assert.equal(existsSync(lock), false);
});

test("detachment blocks probes and a restoration during snapshot requires another inspection", (t) => {
  const { dir, env, run } = fixture(t);
  run("setup", "chrome", "Default");
  assert.equal(run(...attach).status, 0);
  const cwd = join(dir, "pi-surfer", "pi-3456789abc");
  const marker = join(cwd, "tab-lost");
  writeFileSync(marker, "detached");
  assert.match(run("status").stdout, /target lost/);
  assert.match(run("run", "snapshot").stderr, /may still be open/);
  assert.equal(readFileSync(join(dir, "probes"), "utf8"), "probe ");
  writeFileSync(join(cwd, "interrupted"), "initial");
  rmSync(marker);
  env.RESTORE_DURING_SNAPSHOT = "1";
  assert.match(run("run", "snapshot").stderr, /restored during snapshot/);
  assert.match(run("run", "click", "e1").stderr, /fresh snapshot/);
  delete env.RESTORE_DURING_SNAPSHOT;
  assert.equal(run("run", "snapshot").status, 0);
  assert.equal(run("run", "click", "e1").status, 0);
});

test("authorized reconnect replaces only a lost managed session without probing it", (t) => {
  const { dir, run } = fixture(t);
  run("setup", "chrome", "Default");
  const reconnect = [...attach, "--reconnect"];
  assert.equal(run(...attach).status, 0);
  assert.match(run(...reconnect).stderr, /Already connected/);
  const cwd = join(dir, "pi-surfer", "pi-3456789abc");
  writeFileSync(join(cwd, "tab-lost"), "detached");
  assert.match(run(...attach).stderr, /Target lost.*--reconnect/);
  const busy = join(cwd, "command.lock");
  writeFileSync(busy, String(process.pid));
  assert.match(run(...reconnect).stderr, /Session busy/);
  assert.ok(existsSync(busy));
  rmSync(busy);
  assert.equal(readFileSync(join(dir, "probes"), "utf8"), "probe ");
  assert.match(run(...reconnect).stdout, /Connected:/);
  assert.equal(readFileSync(join(dir, "probes"), "utf8"), "probe probe ");
  assert.equal(run("run", "snapshot").status, 0);
  rmSync(join(dir, "pi-surfer", "pi-3456789abc.label"));
  writeFileSync(join(cwd, "tab-lost"), "detached");
  assert.match(run(...reconnect).stderr, /unmanaged/);
  assert.ok(existsSync(join(dir, "session")));
});

test("lost tabs block probes, including detach cleanup, until a fresh attachment", (t) => {
  const { env, run, dir } = fixture(t);
  assert.equal(run("setup", "chrome", "Default").status, 0);
  assert.equal(run(...attach).status, 0);
  env.LOST = "1";
  assert.match(run("run", "snapshot").stderr, /Tab lost \(ownership\)/);
  delete env.LOST;
  assert.match(run("status").stdout, /tab lost.*ownership/);
  assert.match(run("run", "click", "e1").stderr, /Tab lost/);
  assert.equal(run("detach").status, 0);
  assert.equal(readFileSync(join(dir, "probes"), "utf8"), "probe probe ");
  assert.equal(run(...attach).status, 0);
  assert.equal(run("run", "snapshot").status, 0);
  rmSync(join(dir, "session"));
  assert.match(run("status").stdout, /disconnected.*Example/);
});

test("recovery allows a snapshot but never forwards the interrupted click", (t) => {
  const { env, run } = fixture(t);
  assert.equal(run("setup", "chrome", "Default").status, 0);
  assert.equal(run(...attach).status, 0);
  env.RECOVER = "1";
  const click = run("run", "click", "e12");
  assert.match(click.stderr, /Restored the approved tab/);
  assert.equal(click.status, 1);
  assert.doesNotMatch(click.stdout, /click/);
  assert.match(run("run", "snapshot").stdout, /snapshot/);
});

test("lost tracking stops work but never prevents detach", (t) => {
  const { env, run, dir } = fixture(t);
  assert.equal(run("setup", "chrome", "Default").status, 0);
  env.NO_TRACKING = "1";
  assert.equal(run(...attach).status, 1);
  assert.equal(existsSync(join(dir, "session")), false);
  delete env.NO_TRACKING;
  assert.equal(run(...attach).status, 0);
  env.NO_TRACKING = "1";
  assert.equal(run("run", "click", "e12").status, 1);
  const result = run("detach");
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Some tabs may remain/);
});

test("clean installation needs no global Playwright or personal configuration", (t) => {
  const { dir, env, run } = fixture(t);
  env.PATH = "/usr/bin:/bin";
  env.HOME = dir;
  env.PWTEST_DAEMON_SESSION_DIR = join(dir, "daemon");
  const status = run("status");
  assert.equal(status.status, 0, status.stderr);
  assert.match(status.stdout, /STATE/);
  assert.match(run(...attach).stderr, /\/surfer setup/);
});

test("Pi injects the bundled path and browser policy; setup can be cancelled", async () => {
  let command, hook, guard;
  surfer({
    registerCommand(name, spec) {
      assert.equal(name, "surfer");
      command = spec;
    },
    on(name, fn) {
      if (name === "tool_call") {
        guard = fn;
        return;
      }
      assert.equal(name, "before_agent_start");
      hook = fn;
    },
  });
  const blocked = (command) =>
    guard({ toolName: "bash", input: { command } })?.block;
  for (const line of [
    "playwright-cli -s=test attach --extension=chrome",
    `node '/tmp/playwright-cli.js' attach`,
    "npx playwright-cli attach --cdp=extension://chrome",
    "playwright-cli -s=test detach",
    "playwright-cli -s=pi-3456789abc tab-new",
  ])
    assert.equal(blocked(line), true);
  for (const line of [
    "playwright-cli -s=test open about:blank",
    "pi-surfer attach Example example.org Inspect",
    "playwright-cli -s=test tab-new",
    "playwright-cli -s=test close",
  ])
    assert.equal(blocked(line), undefined);
  const prompt = (skills) =>
    hook({ systemPrompt: "Original", systemPromptOptions: { skills } });
  const { systemPrompt } = await prompt([]);
  assert.ok(systemPrompt.includes("/surfer setup"));
  assert.ok(
    systemPrompt.includes("@playwright/cli/skills/playwright-cli/SKILL.md"),
  );
  const existing = await prompt([{ name: "playwright-cli" }]);
  assert.ok(existing.systemPrompt.includes("installed playwright-cli skill"));
  assert.ok(!existing.systemPrompt.includes("SKILL.md"));
  assert.ok(systemPrompt.startsWith("Original"));
  assert.ok(systemPrompt.includes(cli));
  assert.match(systemPrompt, /max 70 ASCII characters/);
  assert.match(
    systemPrompt,
    /no approval request was sent.*same scope and retry without asking/,
  );
  assert.match(
    systemPrompt,
    /Never retry failed, rejected or expired browser requests without asking first/,
  );
  assert.match(systemPrompt, /Do not detach between browser interactions/);
  await command.handler("setup", {
    ui: {
      select: async () => undefined,
      notify: (message) => assert.match(message, /No supported browser/),
    },
  });
});
