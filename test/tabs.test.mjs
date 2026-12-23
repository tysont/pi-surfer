// ABOUTME: Exercise the actual serialized daemon script without a browser.
// ABOUTME: Check popup ownership and cleanup under changing tab order.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { script } from "../bin/tabs.mjs";

function fixture() {
  const pages = [];
  const context = { pages: () => pages, newPage };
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
  await assert.rejects(run(unrelated, "before"));
  await run(second, "cleanup");
  assert.deepEqual(pages, [original, existing, unrelated, paused]);
});

test("multiple tabs require opt-in; single retains selected work and protects original", async () => {
  const { pages, run, original } = fixture();
  await assert.rejects(run(original, "cleanup"));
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
