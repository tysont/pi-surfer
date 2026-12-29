# pi-surfer

Identify the Pi session asking for personal browser access. The Playwright extension's approval request carries a label like:

    Example / Inspect search filters / example.org / Pi 12345678-9abc

Headless work stays separate. No background service, desktop notifications or idle timeout. Only one managed approval can be pending at a time; existing connections can continue in parallel.

## Install

On macOS or Linux with Node 22.18+ and Pi (tested on Pi 1.11.0), install from Git:

```sh
pi install git:github.com/tysont/pi-surfer
```

Restart Pi or run `/reload`. Pi installs `@playwright/cli` 0.1.26 and its skill with the package. Existing `playwright-cli` on PATH and a loaded Playwright skill take precedence. No global npm install or AGENTS.md edits are needed. A machine without a compatible browser still needs a browser download for headless work.

For local development run `npm ci` in the checkout before `pi install /absolute/path/to/pi-surfer`. Optionally symlink `bin/pi-surfer.mjs` onto your PATH as `pi-surfer` for standalone terminal use.

For optional personal access, install the [Playwright browser extension](https://github.com/microsoft/playwright-cli) in the profile you want to share. Run **`/surfer setup`** to enable personal requests. Choose an installed browser, then an existing profile. Setup detects Chrome, Brave and Edge in standard macOS and Linux locations, reads local profile names and puts current selections first. It does not launch the browser or check the extension. Cancel either menu to keep your settings. Without configuration, personal requests fail closed.

## Use

- `/surfer` or `/surfer status` shows pending approvals, connected sessions, detected tab loss and unexpected disconnects, plus the last recorded managed extra tab count. Status never queries the page. Connected means the daemon is reachable and no loss has been reported, not that the page is responsive. Unmanaged attachments have no label.
- `/surfer detach` disconnects this Pi session without closing the personal browser.
- `pi-surfer status` works outside Pi. From the owning Pi shell, use `pi-surfer attach Example example.org 'Inspect search filters'`, `pi-surfer run snapshot`, then `pi-surfer detach` when finished. Shell commands require Pi's `PI_SESSION_ID` environment variable. `pi-surfer setup` prints the current configuration; `pi-surfer setup chrome Default` selects Chrome's default profile.

### Personal tabs

By default Surfer keeps the original tab and at most one working popup. When Playwright reports a popup from the working page during an action, Surfer follows it and closes superseded managed popups. Take a fresh snapshot after switching. Detach closes managed extras unless you request `pi-surfer detach --keep-tabs`. It does not clean up older unmanaged sessions.

For approved comparisons, use `pi-surfer tabs multiple 'Compare results'`, then `pi-surfer run tab-new` and `pi-surfer run goto URL`. Use `run tab-list` and `run tab-select INDEX` to switch between the original and managed tabs. `run tab-close` closes only the current managed extra. `pi-surfer tabs single` keeps the current tab and the original. Arbitrary `run-code` is reserved for internal tracking.

`target lost` means Playwright lost the approved automation target, not necessarily that the browser tab closed. Recheck status shortly. New attachments can recover a reannounced Chromium target in the same context using its original target ID, never a URL, title or position. This uses read-only Playwright internals; missing identity, changed IDs and crashes stop automatic recovery. A restored target shows `interrupted` until a fresh snapshot succeeds. The session's `lifecycle.log` records timestamps and event names only. Once loss is detected, Surfer stops issuing page commands (including detach cleanup) so Playwright won't keep creating blank tabs. If the current tab is unrelated but the original page object survives, Surfer reselects and verifies the original. Take a fresh snapshot before deciding what to do next; interrupted actions are never replayed. A stale element reference alone only needs a fresh snapshot. If loss persists, ask before reconnecting. Once authorized, repeat the original `attach` command with `--reconnect` (allow 120 seconds for the command). Surfer detaches only a lost, managed session without probing its pages, then requests fresh approval with a 90-second connection timeout. A healthy connection is never replaced. Select the existing tab **before** clicking Allow; selecting nothing grants a new blank tab. Keep the tab in its Playwright group while working: removing it can revoke access without closing it.

Tracking uses Playwright page objects, not titles or URL matches. Unreported popups (including some links without an opener), late popups and independently opened tabs are left alone. Avoid interacting with the working tab during automation: a popup you trigger from it during an action can be mistaken for the agent's. If tracking fails, check tabs manually. A Pi Bash hook blocks common direct Playwright attachment commands and managed session selectors; it cannot police arbitrary scripts or other terminals.

The extension supplies instructions to announce the target and actions, obtain permission, reuse an approved connection within scope and ask before retrying failed, denied or expired browser requests. Keep the purpose within 70 ASCII characters. Only when Surfer reports a local validation error and confirms no approval request was sent may the agent fix formatting and retry within the same scope without asking. If approval is pending, wait. **Labels and instructions are not a sandbox.** Approval can expose other browser data; only approve trusted agents. Session identifiers are for coordination, not authentication. Never put secrets or sensitive URLs in labels. Direct Playwright commands outside this package are not managed. Changes to Playwright's header handling may affect labels.

Configuration: `~/.config/pi-surfer/config.json`. Local state and potentially sensitive session artifacts: `~/.local/state/pi-surfer/`. Both respect XDG overrides. `/surfer status` distinguishes busy commands from abandoned locks. Wait for busy commands. When the owner has exited, `run snapshot` or `detach` automatically reclaims the command lock. After an interruption, inspect a fresh snapshot before acting; the original action may have succeeded. Do not close browser tabs to clear locks. For an abandoned approval, only after the user confirms no prompt remains and authorizes another request, append `--recover-approval` to `attach`. This cannot override a live owner. Locks never expire based on age.

## Development

Run `npm ci` and `npm run check` for type checking and tests. Tests use a temporary Playwright double and an isolated CLI status check, never your personal browser. The Pi entry point is TypeScript; the bundled CLI is type-checked native Node ESM so it also runs from installed packages without a build step.
