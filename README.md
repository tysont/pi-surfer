# pi-browser

Identify the Pi session asking for personal browser access. The Playwright extension's approval request carries a label like:

    Example / Inspect search filters / example.org / Pi 12345678-9abc

Headless work stays separate. No background service, desktop notifications or idle timeout. Only one managed approval can be pending at a time; existing connections can continue in parallel.

## Install

Use macOS or Linux, Node 22.18+ and Pi (tested with Pi 1.11.0 and `@playwright/cli` 0.1.26). Install the Playwright browser extension in the profile you want to share. See [Playwright CLI](https://github.com/microsoft/playwright-cli) for prerequisites.

```sh
npm install -g @playwright/cli@0.1.26
pi install /absolute/path/to/pi-browser
```

For a published Git checkout, use `pi install git:github.com/tysont/pi-browser` instead of the local path. Restart Pi or run `/reload`. The package includes its CLI; agents do not need a second install. For an optional standalone terminal command, run `npm link` from a trusted local checkout, or symlink `bin/pi-browser.mjs` onto your PATH.

Run **`/browser setup`** to enable personal requests. Choose `chrome` or `msedge` and enter the profile **directory name**, not its display name. For Brave use `chrome`, a directory such as `Profile 1`, and the full executable path (macOS: `/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`). Setup checks the CLI and any supplied executable, but does not launch the browser or check the extension. Without configuration, personal requests fail closed.

## Use

- `/browser` or `/browser status` lists pending and connected sessions without reading tabs. Unmanaged attachments have no label.
- `/browser detach` disconnects this Pi session without closing the personal browser.
- `pi-browser status` works outside Pi. From the owning Pi shell, use `pi-browser attach Example example.org 'Inspect search filters'`, `pi-browser run snapshot`, then `pi-browser detach` when finished. Shell commands require Pi's `PI_SESSION_ID` environment variable. `pi-browser setup` prints the current configuration; `pi-browser setup chrome Default` selects Chrome's default profile.

The extension supplies instructions to announce the target and actions, obtain permission, reuse an approved connection within scope and ask before retrying. **Labels and instructions are not a sandbox.** Approval can expose other browser data; only approve trusted agents. Session identifiers are for coordination, not authentication. Never put secrets or sensitive URLs in labels. Direct Playwright commands outside this package are not managed. Changes to Playwright's header handling may affect labels.

Configuration: `~/.config/pi-browser/config.json`. Local state and potentially sensitive session artifacts: `~/.local/state/pi-browser/`. Both respect XDG overrides. If an attach process dies abruptly, inspect `/browser status` and verify the requesting process is gone and no prompt remains before manually removing `approval.lock` in the state directory. Do not retry without permission.

## Development

Run `npm ci` and `npm run check` for type checking and tests. Tests use a temporary Playwright double, never your personal browser. The Pi entry point is TypeScript; the bundled CLI is type-checked native Node ESM so it also runs from installed packages without a build step.
