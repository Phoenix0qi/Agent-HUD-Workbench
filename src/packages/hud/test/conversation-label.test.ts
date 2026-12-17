import assert from "node:assert/strict";
import test from "node:test";
import type { Approval, IslandEvent } from "@agent-hud/protocol";
import {
  completionLabel,
  questionLabel,
  questionProject,
} from "../src/alerts/conversation-label.ts";

const sample: Approval = {
  id: "question",
  source: "codex",
  toolName: "hud_ask_user",
  sessionId: "chat",
  kind: "question",
  title: "选择格式？请给出原因。",
  sessionTitle: "修复导出失败",
  sessionCwd: "C:\\workspace\\报表",
  createdAt: "",
  input: "",
  allowsAlways: false,
};

test("compact and expanded questions identify the originating chat", () => {
  assert.equal(questionLabel(sample, true), "修复导出失败");
  assert.equal(questionProject(sample), "报表");
  const twin = { ...sample, sharedSessionTitle: true };
  assert.equal(questionLabel(twin, true), "选择格式？ · 修复导出失败");
  assert.equal(questionLabel(twin, false), "修复导出失败");
  assert.equal(
    questionLabel(
      { ...twin, title: "Choose the format. Then continue." },
      true,
    ),
    "Choose the format. · 修复导出失败",
  );
});

test("question uses current assignment while keeping the original working directory", () => {
  const session = {
    project: "D:/new",
    projectLabel: "新项目",
    cwd: sample.sessionCwd,
  };
  assert.equal(questionProject(sample, session), "新项目");
  assert.equal(
    questionProject(sample, { ...session, projectless: true }, "未分配"),
    "未分配",
  );
  assert.equal(questionProject(sample, { project: "D:/new" }), "new");
  assert.equal(questionProject(sample, {}), "报表");
});

test("an unresolved request retains its own question and project", () => {
  assert.equal(
    questionLabel({ ...sample, sessionTitle: undefined }, true),
    "选择格式？",
  );
  assert.equal(
    questionProject({ ...sample, sessionCwd: null, cwd: "/repo/old" }),
    "old",
  );
});

test("completed alerts use the captured conversation title after it leaves the session list", () => {
  const event: IslandEvent = {
    id: "done",
    kind: "completion",
    at: "",
    source: "codex",
    title: "导出修复",
    cwd: "/repo/报表",
  };
  assert.equal(completionLabel(event, "Codex"), "导出修复");
  assert.equal(completionLabel({ ...event, title: "" }, "Codex"), "报表");
  assert.equal(
    completionLabel({ ...event, title: "", cwd: null }, "Codex"),
    "Codex",
  );
});
