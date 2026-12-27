// ABOUTME: Observe the approved Chromium target inside the Playwright daemon.
// ABOUTME: Stop commands across detachments until the same target returns and is inspected.
const {
  appendFileSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require("node:fs");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");

// The extension forbids attaching another debugger. Read only the identity already
// held by the in-process driver. Missing or changed internals disable recovery.
function targetId(page) {
  try {
    const id = page._connection?.toImpl?.(page)?.delegate?._targetId;
    if (typeof id === "string" && id.length) return id;
  } catch {
    // A disposed Page no longer has a dispatcher.
  }
}

exports.default = ({ page }) => {
  const context = page.context();
  if (context.__surferWatch) return;
  const dir = process.cwd();
  const marker = join(dir, "tab-lost");
  const log = join(dir, "lifecycle.log");
  const watched = new WeakSet();
  let original,
    identity,
    detached = false,
    stopped = false;
  function record(event) {
    try {
      appendFileSync(log, `${new Date().toISOString()} ${event}\n`, {
        mode: 0o600,
      });
    } catch {
      // Diagnostics must not affect ownership checks.
    }
  }
  function stop(reason) {
    if (stopped) return;
    stopped = reason !== "detached";
    record(reason);
    try {
      writeFileSync(marker, reason, { mode: 0o600 });
    } catch {
      stopped = true;
      console.error("Surfer could not record target loss.");
    }
  }
  function restore(candidate) {
    if (
      stopped ||
      !detached ||
      !identity ||
      candidate.isClosed() ||
      candidate.context() !== context
    )
      return;
    if (targetId(candidate) !== identity) {
      record("unverified-page");
      return;
    }
    const state = context.__piSurfer;
    if (!state || state.original !== original || !original.isClosed()) return;
    try {
      if (readFileSync(marker, "utf8") !== "detached") return;
      writeFileSync(join(dir, "interrupted"), randomUUID(), { mode: 0o600 });
      state.original = candidate;
      state.owned.delete(candidate);
      delete state.expected;
      delete state.latest;
      detached = false;
      context.__surferWatch(candidate, true);
      rmSync(marker);
      record("same-target-restored");
    } catch {
      stop("ownership");
    }
  }
  context.on("page", restore);
  context.once("close", () => {
    stopped = true;
    record("context-ended");
  });
  context
    .browser?.()
    ?.once("disconnected", () => record("browser-disconnected"));
  context.__surferWatch = (tab, approved = false) => {
    if (!watched.has(tab)) {
      watched.add(tab);
      tab.once("crash", () => stop("crashed"));
    }
    if (!approved) return;
    original = tab;
    identity = targetId(tab);
    record(identity ? "tracking-target" : "tracking-page-only");
    function lost() {
      if (stopped || original !== tab || detached) return;
      detached = true;
      stop("detached");
      for (const candidate of context.pages()) restore(candidate);
    }
    tab.once("close", lost);
    if (tab.isClosed()) lost();
  };
};
