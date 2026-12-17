import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(
  new URL("./codex/Configure-CodexQuestions.ps1", import.meta.url),
);
const marker = "<!-- agent-hud-workbench:codex-questions:v1 -->";

function profile(t) {
  const base = path.resolve(tmpdir());
  const folder = mkdtempSync(path.join(base, "agent-hud-policy-"));
  t.after(() => {
    if (path.dirname(path.resolve(folder)) === base)
      rmSync(folder, { recursive: true, force: true });
  });
  function run(action, expected = 0) {
    const shell = path.join(
      process.env.SystemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const result = spawnSync(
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
      ],
      {
        env: { ...process.env, CODEX_HOME: folder },
        windowsHide: true,
        encoding: "utf8",
      },
    );
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stdout + result.stderr);
  }
  return {
    run,
    global: path.join(folder, "AGENTS.md"),
    override: path.join(folder, "AGENTS.override.md"),
  };
}

const windows = { skip: process.platform !== "win32" };

test(
  "the two double-click CMD entries work from a path with spaces and Chinese names",
  windows,
  (t) => {
    const p = profile(t);
    for (const [entry, enabled] of [
      ["启用", true],
      ["停用", false],
    ]) {
      const result = spawnSync(process.env.ComSpec, ["/d", "/q"], {
        env: {
          ...process.env,
          CODEX_HOME: path.dirname(p.global),
          AGENTHUD_QA_ENTRY: path.join(
            path.dirname(script),
            entry + " Codex 双端追问.cmd",
          ),
        },
        input: 'call "%AGENTHUD_QA_ENTRY%" <nul\r\nexit /b %ERRORLEVEL%\r\n',
        windowsHide: true,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr.toString());
      assert.equal(readFileSync(p.global, "utf8").includes(marker), enabled);
    }
  },
);

test(
  "a fresh profile gets one portable rule; later unrelated text survives removal",
  windows,
  (t) => {
    const p = profile(t);
    p.run("Enable");
    const once = readFileSync(p.global, "utf8");
    assert.equal(once.split(marker).length, 2);
    for (const tool of [
      "hud_ask_user",
      "hud_answer_question",
      "hud_question_result",
    ])
      assert.ok(once.includes(tool));
    assert.ok(once.includes("逐字引用原题"));
    assert.doesNotMatch(once, /[A-Za-z]:[\\/]/);
    p.run("Enable");
    assert.equal(readFileSync(p.global, "utf8"), once);
    writeFileSync(p.global, once + "其他项目说明\n");
    p.run("Disable");
    assert.equal(readFileSync(p.global, "utf8"), "其他项目说明\n");
  },
);

test(
  "a nonempty override wins and round-trips prior UTF-8 bytes",
  windows,
  (t) => {
    const p = profile(t);
    const prior = "\uFEFF# 我的配置\n\n保留末尾无换行";
    writeFileSync(p.global, "ordinary\n");
    writeFileSync(p.override, prior);
    p.run("Enable");
    assert.equal(readFileSync(p.global, "utf8"), "ordinary\n");
    assert.ok(readFileSync(p.override, "utf8").startsWith(prior));
    p.run("Disable");
    assert.equal(readFileSync(p.override, "utf8"), prior);
    assert.equal(readFileSync(p.global, "utf8"), "ordinary\n");
  },
);

test(
  "existing manual rules and later edits to managed text stay intact",
  windows,
  (t) => {
    const p = profile(t);
    const original =
      "# 本机 Codex 聊天的默认提问方式\nhud_ask_user hud_answer_question hud_question_result 逐字引用原题";
    writeFileSync(p.global, original);
    p.run("Enable");
    p.run("Disable");
    assert.equal(readFileSync(p.global, "utf8"), original);
    writeFileSync(p.global, "");
    writeFileSync(p.override, "\n");
    p.run("Enable");
    const modified = readFileSync(p.global, "utf8").replace(
      "先确认的答案",
      "我手动改过的答案",
    );
    writeFileSync(p.global, modified);
    p.run("Disable", 1);
    assert.equal(readFileSync(p.global, "utf8"), modified);
    assert.equal(readFileSync(p.override, "utf8"), "\n");
  },
);
