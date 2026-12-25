// ABOUTME: Track Playwright Page objects in the owning daemon, not URLs or mutable indices.
// ABOUTME: Preserve the approved tab and ignore unrelated pages in the same context.

/** @typedef {import('playwright-core').Page} Page */
/** @typedef {{original: Page, owned: Set<Page>, listener?: (popup: Page) => void, source?:Page, expected?:Page, latest?:Page, multiple:boolean}} State */

// Serialized into Playwright's run-code VM. Keep all runtime dependencies local.
/** @param {Page} page @param {string} action */
export async function track(page, action) {
  const context =
    /** @type {import('playwright-core').BrowserContext & {__piSurfer?:State, __surferWatch?:(tab:Page, original?:boolean)=>void}} */ (
      page.context()
    );
  if (action === "init") {
    if (context.__piSurfer) throw Error("Already tracking this browser");
    if (!context.__surferWatch) throw Error("Missing tab monitor");
    context.__surferWatch(page, true);
    context.__piSurfer = { original: page, owned: new Set(), multiple: false };
  }
  const state = context.__piSurfer;
  if (!state) return { lost: "ownership" };
  const { original, owned } = state;
  if (original.isClosed()) return { lost: "closed" };
  if (state.listener && state.source) {
    state.source.off("popup", state.listener);
    delete state.listener;
    delete state.source;
  }
  for (const tab of owned) if (tab.isClosed()) owned.delete(tab);
  if (state.expected) {
    const expected = state.expected;
    delete state.expected;
    if (action !== "cleanup" && page !== expected)
      throw Error("Tab order changed");
  }
  const recognized = page === original || owned.has(page);
  if (
    !recognized &&
    ["verify", "before", "after", "snapshot"].includes(action)
  ) {
    const index = context.pages().indexOf(original);
    if (index < 0) return { lost: "ownership" };
    state.expected = original;
    delete state.latest;
    return {
      count: owned.size,
      multiple: state.multiple,
      select: index,
      recovered: true,
    };
  }
  if (action === "single" && !recognized)
    throw Error("Unrecognized working tab");
  let target = page;
  if (action.startsWith("select:")) {
    target = context.pages()[Number(action.slice(7))];
    if (!target || (target !== original && !owned.has(target)))
      throw Error("Unrecognized tab");
  }
  if (action === "before" || action === "new") {
    if (!recognized) throw Error("Unrecognized working tab");
    if (action === "new") {
      if (!state.multiple) throw Error("Multiple tabs require a reason");
      target = await context.newPage();
      context.__surferWatch?.(target);
      owned.add(target);
    } else {
      const prior = new Set(context.pages());
      state.source = page;
      const expires = Date.now() + 30000;
      state.listener = (popup) => {
        if (Date.now() < expires && !prior.has(popup) && popup !== original) {
          context.__surferWatch?.(popup);
          owned.add(popup);
          state.latest = popup;
        }
      };
      page.on("popup", state.listener);
    }
  }
  if (action === "multiple") state.multiple = true;
  if (action === "single") state.multiple = false;
  const follow = action === "after" && state.latest && owned.has(state.latest);
  if (follow && !state.multiple && state.latest) target = state.latest;
  delete state.latest;

  if (action === "close" && !owned.has(page)) throw Error("Protected tab");
  for (const tab of owned) {
    if (
      action === "cleanup" ||
      (action === "close" && tab === page) ||
      (!state.multiple && (follow || action === "single") && tab !== target)
    ) {
      await tab.close();
      owned.delete(tab);
    }
  }
  const pages = context.pages();
  if (target !== page && !target.isClosed()) state.expected = target;
  return {
    count: owned.size,
    multiple: state.multiple,
    select: target !== page && !target.isClosed() ? pages.indexOf(target) : -1,
  };
}

/** @param {string} action */
export function script(action) {
  return `async page => (${track.toString()})(page,${JSON.stringify(action)})`;
}
