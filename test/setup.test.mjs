// ABOUTME: Check profile selection against temporary Chromium metadata.
// ABOUTME: Verify setup never requires typing or selecting an absent profile.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setup } from "../src/setup.ts";

test("current browser and profile come first; uninstalled profiles stay hidden", async (t) => {
  const data = mkdtempSync(join(tmpdir(), "surfer-profiles-"));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  for (const dir of ["Default", "Profile 1", "Guest Profile"])
    mkdirSync(join(data, dir));
  writeFileSync(
    join(data, "Local State"),
    JSON.stringify({
      profile: {
        info_cache: {
          Default: { name: "Home" },
          "Profile 1": { name: "Work" },
          "Profile 2": { name: "Removed" },
        },
      },
    }),
  );
  const browsers = [
    {
      name: "Google Chrome",
      channel: "chrome",
      path: "/Applications/Chrome",
      data,
    },
    {
      name: "Brave Browser",
      channel: "chrome",
      path: "/Applications/Brave",
      data,
    },
  ];
  const saved = {
    channel: "chrome",
    profile: "Profile 1",
    executablePath: browsers[1].path,
  };
  const menus = [];
  const result = await setup(
    {
      select: async (_, options) => {
        menus.push(options);
        return options[0];
      },
    },
    { browsers, saved },
  );
  assert.deepEqual(menus, [
    ["Brave Browser (current)", "Google Chrome"],
    ["Work (current)", "Home"],
  ]);
  assert.deepEqual(result, ["chrome", "Profile 1", saved.executablePath]);
  assert.deepEqual(
    await setup(
      { select: async (_, options) => options[1] },
      { browsers, saved },
    ),
    ["chrome", "Profile 1"],
  );
  assert.equal(
    await setup(
      {
        select: async (_, opts) =>
          opts.find((label) => label.startsWith("Brave")),
      },
      { browsers, saved },
    ),
    undefined,
  );
});

test("missing installs and profiles stop with guidance", async () => {
  const warnings = [];
  const ui = {
    notify: (msg) => warnings.push(msg),
    select: async (_, options) => options[0],
  };
  assert.equal(await setup(ui, { browsers: [] }), undefined);
  assert.equal(
    await setup(ui, {
      browsers: [
        {
          name: "Microsoft Edge",
          channel: "msedge",
          data: "/dev/null/no-profiles",
        },
      ],
    }),
    undefined,
  );
  assert.match(warnings[0], /No supported browser/);
  assert.match(warnings[1], /Open Microsoft Edge/);
});
