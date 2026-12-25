// ABOUTME: Exercise the actual serialized daemon script without a browser.
// ABOUTME: Check popup ownership and cleanup under changing tab order.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { script } from "../bin/tabs.mjs";
import monitor from "../bin/watch.cjs";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function fixture() {
  const pages = [];
  const context = { pages: () => pages, newPage, __surferWatch() {} };
  function newPage() {
    const page = Object.assign(new EventEmitter(), {
      context: () => context,
      isClosed: () => !pages.includes(page),
      close: () => pages.splice(pages.indexOf(page), 1),
    });
    pages.push(page);
    return page;
  }
  const run = (page, action) => eval(script(action))(page);
  return { pages, newPage, run, original: newPage() };
}

test("popup chains replace only managed extras and detach preserves unrelated tabs", async () => {
  const { pages, newPage, run, original } = fixture();
  const existing = newPage();
  await run(original, "init");
  await run(original, "before");
  const unrelated = newPage();
  const first = newPage();
  original.emit("popup", first);
  assert.equal((await run(original, "after")).select, 3);
  await run(first, "before");
  const second = newPage();
  first.emit("popup", second);
  assert.equal((await run(first, "after")).count, 1);
  assert.ok(first.isClosed());
  const paused = newPage();
  second.emit("popup", paused);
  await assert.rejects(run(second, "select:1"));
  const recovery = await run(unrelated, "before");
  assert.equal(recovery.recovered, true);
  assert.equal(recovery.select, 0);
  await assert.rejects(run(unrelated, "verify"), /order changed/);
  await run(second, "cleanup");
  assert.deepEqual(pages, [original, existing, unrelated, paused]);
});

test("daemon records a crash even if close follows, ignoring unrelated pages", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "surfer-watch-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  t.mock.method(process, "cwd", () => dir);
  const { original, newPage, run } = fixture();
  delete original.context().__surferWatch;
  monitor.default({ page: original });
  await run(original, "init");
  const unrelated = newPage();
  monitor.default({ page: unrelated });
  unrelated.emit("crash");
  const marker = join(dir, "tab-lost");
  assert.equal(existsSync(marker), false);
  original.emit("crash");
  original.emit("close");
  assert.equal(readFileSync(marker, "utf8"), "crashed");
});

test("recover the original by identity, never adopt a replacement", async () => {
  const { pages, newPage, run, original } = fixture();
  await run(original, "init");
  const other = newPage();
  pages.reverse();
  assert.equal((await run(other, "snapshot")).select, 1);
  assert.equal((await run(original, "verify")).select, -1);
  original.close();
  assert.deepEqual(await run(other, "before"), { lost: "closed" });
  assert.deepEqual(pages, [other]);
});

test("multiple tabs require opt-in; single retains selected work and protects original", async () => {
  const { pages, run, original } = fixture();
  assert.deepEqual(await run(original, "cleanup"), { lost: "ownership" });
  await run(original, "init");
  await assert.rejects(run(original, "new"));
  await assert.rejects(run(original, "close"));
  await run(original, "multiple");
  assert.equal((await run(original, "new")).select, 1);
  const keep = pages[1];
  assert.equal((await run(keep, "new")).count, 2);
  await run(pages[2], "verify");
  await run(pages[2], "select:1");
  await run(keep, "single");
  assert.deepEqual(pages, [original, keep]);
  await run(keep, "close");
  assert.deepEqual(pages, [original]);
});
