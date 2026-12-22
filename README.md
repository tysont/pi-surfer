# pi-surfer

Identify the Pi session asking for personal browser access. The Playwright extension's approval request carries a label like:

    Example / Inspect search filters / example.org / Pi 12345678-9abc

Headless work stays separate. No background service, desktop notifications or idle timeout. Only one managed approval can be pending at a time; existing connections can continue in parallel.

## Install

On macOS or Linux with Node 22.18+ and Pi (tested on Pi 1.11.0), install from Git once published:

```sh
pi install git:github.com/tysont/pi-surfer
```

Restart Pi or run `/reload`. Pi installs `@playwright/cli` 0.1.26 and its skill with the package. Existing `playwright-cli` on PATH and a loaded Playwright skill take precedence. No global npm install or AGENTS.md edits are needed. A machine without a compatible browser still needs a browser download for headless work.

For local development run `npm ci` in the checkout before `pi install /absolute/path/to/pi-surfer`. Optionally symlink `bin/pi-surfer.mjs` onto your PATH as `pi-surfer` for standalone terminal use.

For optional personal access, install the [Playwright browser extension](https://github.com/microsoft/playwright-cli) in the profile you want to share. Run **`/surfer setup`** to enable personal requests. Choose `chrome` or `msedge` and enter the profile **directory name**, not its display name. For Brave use `chrome`, a directory such as `Profile 1`, and the full executable path (macOS: `/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`). Setup checks the CLI and any supplied executable, but does not launch the browser or check the extension. Without configuration, personal requests fail closed.

## Use

- `/surfer` or `/surfer status` lists pending and connected sessions without reading tabs. Unmanaged attachments have no label.
- `/surfer detach` disconnects this Pi session without closing the personal browser.
- `pi-surfer status` works outside Pi. From the owning Pi shell, use `pi-surfer attach Example example.org 'Inspect search filters'`, `pi-surfer run snapshot`, then `pi-surfer detach` when finished. Shell commands require Pi's `PI_SESSION_ID` environment variable. `pi-surfer setup` prints the current configuration; `pi-surfer setup chrome Default` selects Chrome's default profile.

The extension supplies instructions to announce the target and actions, obtain permission, reuse an approved connection within scope and ask before retrying. **Labels and instructions are not a sandbox.** Approval can expose other browser data; only approve trusted agents. Session identifiers are for coordination, not authentication. Never put secrets or sensitive URLs in labels. Direct Playwright commands outside this package are not managed. Changes to Playwright's header handling may affect labels.

Configuration: `~/.config/pi-surfer/config.json`. Local state and potentially sensitive session artifacts: `~/.local/state/pi-surfer/`. Both respect XDG overrides. If an attach process dies abruptly, inspect `/surfer status` and verify the requesting process is gone and no prompt remains before manually removing `approval.lock` in the state directory. Do not retry without permission.

## Development

Run `npm ci` and `npm run check` for type checking and tests. Tests use a temporary Playwright double and an isolated CLI status check, never your personal browser. The Pi entry point is TypeScript; the bundled CLI is type-checked native Node ESM so it also runs from installed packages without a build step.
