import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(
  new URL("./codex/Transfer-HudAppearance.ps1", import.meta.url),
);
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const shell = path.join(
  process.env.SystemRoot || "",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);

test(
  "transfer only public display settings across unlike monitors and preserve destination data",
  { skip: process.platform !== "win32" },
  (t) => {
    const temp = path.resolve(tmpdir());
    const work = mkdtempSync(path.join(temp, "agent-hud-layout-"));
    t.after(() => {
      if (path.dirname(work) === temp)
        rmSync(work, { recursive: true, force: true });
    });
    const input = path.join(work, "浮窗设置.json");
    function machine(name, saved) {
      const data = path.join(work, name);
      const folder = path.join(data, "session-chat");
      mkdirSync(folder, { recursive: true });
      const file = path.join(folder, "presentation.json");
      writeFileSync(file, JSON.stringify(saved, null, 2));
      const env = { ...process.env, AGENTHUD_DATA_DIR: data };
      const run = (action, index, expected = 0) => {
        const r = spawnSync(
          shell,
          [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            script,
            "-Action",
            action,
            "-FilePath",
            input,
            "-ScreenIndex",
            String(index),
          ],
          { env, windowsHide: true, encoding: "utf8" },
        );
        assert.ifError(r.error);
        assert.equal(r.status, expected, r.stderr + r.stdout);
      };
      return { file, folder, run, env };
    }
    const source = machine("PC A", {
      version: 3,
      global: { clipboardShortcut: "SECRET_hotkey" },
      screenDefaults: { autoHide: true },
      screens: {
        SECRET_serial_A: {
          edge: "right",
          darkPalette: "graphite",
          lightPalette: "linen",
          solidTransparency: 0.65,
          chatScrollbarOpacity: 0.25,
          chatWindowWidth: 1030,
          monitorIndex: 4,
        },
      },
      sources: { SECRET_source: { reminders: true } },
      sharedLayout: { order: ["api:deepseek"] },
      layouts: {
        SECRET_serial_A: {
          hud: { agents: ["deepseek", "hermes", "SECRET_private"] },
          order: ["hermes", "api:deepseek", "SECRET_vendor"],
          sections: [
            "sessions",
            "quotaHistory",
            "blocks",
            "planValue",
            "SECRET_custom",
          ],
          hiddenSections: ["tokens"],
          blocks: {
            "api:deepseek": { hidden: true, accounts: ["SECRET_email"] },
          },
          sessions: { projects: ["SECRET_project"] },
          style: { width: 620, spacing: "roomy", separators: false },
          countdown: false,
        },
      },
    });
    const prior = {
      version: 3,
      global: { animations: false },
      sources: { preserve: { reminders: false } },
      screenDefaults: { restStyle: "bar" },
      screens: {
        local_A: { mode: "notch", monitorIndex: 9 },
        local_B: { edge: "left" },
      },
      sharedLayout: { style: { width: 700 } },
      layouts: {
        local_A: {
          hud: { agents: ["private-target", "openai"] },
          order: ["oldCustom", "codex"],
          custom: { oldCustom: { text: "hello" } },
          blocks: {
            "api:deepseek": { accounts: ["target@example"], widget: "chart" },
          },
          sessions: { projects: ["target/path"] },
        },
        local_B: { style: { width: 740 } },
      },
    };
    const target = machine("PC B", prior);
    const original = readFileSync(target.file);
    source.run("Export", 1);
    const preset = read(input);
    assert.doesNotMatch(JSON.stringify(preset), /SECRET/);
    assert.deepEqual(preset.order, ["hermes", "api:deepseek"]);
    assert.equal(preset.display.chatScrollbarOpacity, 0.25);
    assert.equal(preset.display.chatWindowWidth, 1030);
    assert.equal(preset.display.autoHide, true);
    assert.equal(preset.display.darkPalette, "graphite");
    assert.equal(preset.display.lightPalette, "linen");
    assert.equal(preset.display.solidTransparency, 0.65);
    target.run("Import", 1);
    const result = read(target.file);
    assert.deepEqual(result.screens.local_B, prior.screens.local_B);
    assert.deepEqual(result.layouts.local_B, prior.layouts.local_B);
    assert.deepEqual(result.sharedLayout, prior.sharedLayout);
    assert.deepEqual(result.sources, prior.sources);
    assert.deepEqual(result.global, prior.global);
    assert.equal(result.screens.local_A.monitorIndex, 9);
    assert.equal(result.screens.local_A.darkPalette, "graphite");
    assert.equal(result.screens.local_A.lightPalette, "linen");
    assert.equal(result.screens.local_A.solidTransparency, 0.65);
    assert.equal(result.screens.local_A.mode, "notch");
    assert.equal(result.screens.local_A.edge, "right");
    assert.equal(result.screens.local_A.chatWindowWidth, 1030);
    const panel = result.layouts.local_A;
    assert.deepEqual(panel.order, ["oldCustom", "hermes", "api:deepseek"]);
    assert.deepEqual(panel.hud.agents, [
      "private-target",
      "deepseek",
      "hermes",
    ]);
    assert.deepEqual(panel.blocks["api:deepseek"], {
      accounts: ["target@example"],
      widget: "chart",
      hidden: true,
    });
    assert.deepEqual(panel.sessions, prior.layouts.local_A.sessions);
    assert.deepEqual(panel.custom, prior.layouts.local_A.custom);
    assert.deepEqual(panel.sections, preset.sections);
    assert.deepEqual(panel.hiddenSections, ["tokens"]);
    assert.equal(panel.style.width, 620);
    const backup = readdirSync(target.folder).find((x) => x.endsWith(".bak"));
    assert.deepEqual(readFileSync(path.join(target.folder, backup)), original);
    target.run("Import", 1);
    assert.equal(
      readdirSync(target.folder).filter((x) => x.endsWith(".bak")).length,
      1,
    );
    const beforeBad = readFileSync(target.file);
    writeFileSync(input, JSON.stringify({ ...preset, width: "garbage" }));
    target.run("Import", 1, 1);
    assert.deepEqual(readFileSync(target.file), beforeBad);
    writeFileSync(input, JSON.stringify(preset));
    target.run("Import", 0);
    assert.equal(read(target.file).sharedLayout.style.width, 620);
    // Hold the real profile lock so an import must refuse it before reading or writing the file.
    const beforeLocked = readFileSync(target.file);
    const lockTest =
      "$f=[IO.File]::Open((Join-Path $env:AGENTHUD_DATA_DIR 'instance.lock'),'OpenOrCreate','ReadWrite','None');try { & $env:HUD_PWSH -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $env:HUD_TRANSFER -Action Import -FilePath $env:HUD_TEST_PRESET -ScreenIndex 1; exit $LASTEXITCODE } finally {$f.Dispose()}";
    const blocked = spawnSync(
      shell,
      ["-NoProfile", "-NonInteractive", "-Command", lockTest],
      {
        env: {
          ...target.env,
          HUD_PWSH: shell,
          HUD_TRANSFER: script,
          HUD_TEST_PRESET: input,
        },
        windowsHide: true,
      },
    );
    assert.equal(blocked.status, 1);
    assert.deepEqual(readFileSync(target.file), beforeLocked);
  },
);
