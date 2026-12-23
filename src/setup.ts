// ABOUTME: Discover standard Chromium installations and profile names for interactive setup.
// ABOUTME: Translate friendly choices to Playwright arguments without opening a browser.
import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { accessSync, constants, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type UI = Pick<ExtensionUIContext, "select" | "notify">;
type Settings = { channel: string; executablePath?: string; profile: string };

function read<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) ?? undefined;
  } catch {
    return undefined;
  }
}

function executable(path: string) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function discover(
  platform = process.platform,
  home = homedir(),
  config = process.env.XDG_CONFIG_HOME || join(home, ".config"),
) {
  const mac = platform === "darwin";
  const base = mac ? join(home, "Library/Application Support") : config;
  const apps = [
    [
      "Google Chrome",
      "chrome",
      "Google/Chrome",
      "google-chrome",
      "google-chrome-stable",
      "google-chrome",
    ],
    [
      "Brave Browser",
      "chrome",
      "BraveSoftware/Brave-Browser",
      "BraveSoftware/Brave-Browser",
      "brave-browser",
      "brave-browser-stable",
    ],
    [
      "Microsoft Edge",
      "msedge",
      "Microsoft Edge",
      "microsoft-edge",
      "microsoft-edge-stable",
      "microsoft-edge",
    ],
  ];
  const browsers = apps.flatMap(
    ([name, channel, macData, linuxData, ...bins]) => {
      const paths = mac
        ? ["/Applications", join(home, "Applications")].map((root) =>
            join(root, `${name}.app/Contents/MacOS`, name),
          )
        : bins.map((bin) => join("/usr/bin", bin));
      const path = paths.find(executable);
      return path
        ? [{ name, channel, path, data: join(base, mac ? macData : linuxData) }]
        : [];
    },
  );
  const saved = read<Settings>(join(config, "pi-surfer/config.json"));
  return { browsers, saved };
}

function profiles(data: string) {
  const state = read<{
    profile?: { info_cache?: Record<string, { name?: string }> };
  }>(join(data, "Local State"));
  const cache = state?.profile?.info_cache;
  try {
    return readdirSync(data, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^(Default|Profile \d+)$/.test(d.name))
      .map(({ name: dir }) => {
        const raw = cache?.[dir]?.name;
        const name =
          typeof raw === "string"
            ? raw.replace(/[\p{Cc}\p{Cf}]/gu, "").trim()
            : "";
        return { dir, name: name || dir };
      })
      .map(({ dir, name }, _, all) => ({
        dir,
        label:
          all.some((p) => p.dir !== dir && p.name === name) ||
          /\((Default|Profile \d+|current)\)$/.test(name)
            ? `${name} (${dir})`
            : name,
      }));
  } catch {
    return [];
  }
}

async function choose(
  ui: UI,
  title: string,
  labels: string[],
  current?: string,
) {
  const options = [...labels];
  if (current) options.unshift(...options.splice(options.indexOf(current), 1));
  const displayed = options.map((label) =>
    label === current ? `${label} (current)` : label,
  );
  const answer = await ui.select(title, displayed);
  return answer === undefined ? undefined : options[displayed.indexOf(answer)];
}

export async function setup(ui: UI, { browsers, saved } = discover()) {
  if (!browsers.length) {
    ui.notify(
      "No supported browser found. Install Chrome, Brave or Edge, then run /surfer setup again.",
      "warning",
    );
    return;
  }
  const current = browsers.find(
    (b) =>
      saved?.channel === b.channel &&
      (saved.executablePath
        ? saved.executablePath === b.path
        : b.name !== "Brave Browser"),
  );
  const name = await choose(
    ui,
    "Which browser would you like to use?",
    browsers.map((b) => b.name),
    current?.name,
  );
  if (!name) return;
  const browser = browsers.find((b) => b.name === name);
  if (!browser) return;
  const choices = profiles(browser.data);
  if (!choices.length) {
    ui.notify(
      `No profiles found. Open ${name} once to create a profile, then run /surfer setup again.`,
      "warning",
    );
    return;
  }
  const active =
    browser === current
      ? choices.find((p) => p.dir === saved?.profile)
      : undefined;
  const selected = await choose(
    ui,
    `Which ${name} profile would you like to use?`,
    choices.map((p) => p.label),
    active?.label,
  );
  if (!selected) return;
  const profile = choices.find((p) => p.label === selected)?.dir;
  if (!profile) return;
  const custom =
    browser.name === "Brave Browser" ||
    (browser.path.includes("/Applications/") &&
      !browser.path.startsWith("/Applications/"));
  return [browser.channel, profile, ...(custom ? [browser.path] : [])];
}
