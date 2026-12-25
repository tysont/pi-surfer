// ABOUTME: Observe tab loss inside the Playwright daemon without issuing browser commands.
// ABOUTME: A durable stop signal prevents ensureTab from silently replacing a lost tab.
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");

/** @param {{page: import('playwright-core').Page}} options */
exports.default = ({ page }) => {
  const context = page.context();
  if (context.__surferWatch) return;
  const marker = join(process.cwd(), "tab-lost");
  const watched = new WeakSet();
  let stopped = false;
  function stop(reason) {
    if (stopped) return;
    stopped = true;
    try {
      writeFileSync(marker, reason, { mode: 0o600 });
    } catch {
      console.error("Surfer could not record tab loss.");
    }
  }
  context.__surferWatch = (tab, original = false) => {
    if (watched.has(tab)) return;
    watched.add(tab);
    tab.once("crash", () => stop("crashed"));
    if (original) {
      tab.once("close", () => stop("closed"));
      if (tab.isClosed()) stop("closed");
    }
  };
};
