import assert from "node:assert/strict";
import { test } from "node:test";
import type { Approval } from "@agent-hud/protocol";
import {
  answerDecision,
  draftAnswer,
  questionAnswerMode,
  questionDraft,
  questionDraftId,
  questionError,
  subscribeDrafts,
} from "../src/permissions/question-drafts.ts";

const original: Approval = {
  id: "codex-rollout-question:123",
  source: "codex",
  toolName: "request_user_input_async",
  sessionId: "chat",
  kind: "question",
  title: "Tea?",
  input: "",
  createdAt: "",
  allowsAlways: false,
  answersQuestion: false,
  answerFix: "openCodexQuestion",
  questions: [
    {
      id: null,
      answerKey: "tea",
      header: null,
      question: "Tea?",
      multiSelect: true,
      options: ["Green", "Black"].map((label) => ({
        label,
        description: null,
      })),
    },
  ],
};

test("only an answer route can present submission, distinguishing the original window", () => {
  assert.equal(questionAnswerMode(original), "draft");
  assert.equal(
    questionAnswerMode({
      ...original,
      id: "legacy",
      answerFix: "locateCodexQuestion",
    }),
    "draft",
  );
  assert.equal(
    questionAnswerMode({ ...original, answersQuestion: true }),
    "via-window",
  );
  const owner = {
    ...original,
    id: "codex-desktop-question:123",
    answersQuestion: true,
  };
  assert.equal(questionAnswerMode(owner), "direct");
  assert.equal(questionDraftId(original), questionDraftId(owner));
  assert.equal(
    questionAnswerMode({
      ...owner,
      id: "hud-mcp-question:123",
      toolName: "hud_ask_user",
    }),
    "direct",
  );
  assert.equal(
    questionAnswerMode({
      ...original,
      id: "plugin",
      source: "claude",
      answerFix: "installPlugin",
    }),
    "client",
  );
  assert.equal(questionAnswerMode({ ...owner, questions: [] }), "client");
});

test("the copied draft and delivered answer use only the active choices", () => {
  const questions = original.questions!;
  const draft = {
    selected: ["Black", "Green", "not offered"],
    custom: " Peony ",
    own: true,
  };
  assert.deepEqual(draftAnswer(draft, questions[0]), {
    selected: ["Green", "Black"],
    custom: "Peony",
  });
  const decision = answerDecision(
    { tea: { ...draft, own: false }, ignored: draft },
    questions,
    "ignored",
  );
  assert.equal(
    JSON.stringify(decision),
    JSON.stringify({
      kind: "answer",
      answers: { tea: { selected: ["Green", "Black"] } },
    }),
  );
});

test("a failed check updates both card heights and keeps the choice through retry", () => {
  const visible = questionDraft(original);
  const measuringCopy = questionDraft({ ...original });
  const failure =
    "未找到与题目和选项一致的 Codex 表单。未发送，答案已保留。可点「回到原窗口」查看原题后重试。";
  const measured: Array<string | null> = [];
  const unsubscribe = subscribeDrafts(() => {
    measured.push(questionError(original, measuringCopy.snapshot()));
  });
  try {
    visible.changeAnswer("tea", { selected: ["Black"] });
    visible.setError(failure);
    assert.equal(measuringCopy.snapshot(), visible.snapshot());
    assert.deepEqual(measured, [null, failure]);

    const owner = { ...original, id: "codex-desktop-question:123" };
    const handoff = questionDraft(owner).snapshot();
    assert.equal(questionError(owner, handoff), null);
    assert.deepEqual(handoff.answers.tea.selected, ["Black"]);
    const other = questionDraft({ ...original, sessionId: "another" });
    assert.deepEqual(other.snapshot().answers, {});
    assert.equal(questionError(original, other.snapshot()), null);

    visible.setError(null);
    assert.equal(measured.at(-1), null);
    assert.deepEqual(measuringCopy.snapshot().answers.tea.selected, ["Black"]);
    visible.setError(failure);
    visible.changeAnswer("tea", { selected: ["Green"] });
    assert.equal(measured.at(-1), null);
    assert.deepEqual(measuringCopy.snapshot().answers.tea.selected, ["Green"]);
    visible.clear();
    assert.deepEqual(measuringCopy.snapshot().answers, {});
  } finally {
    unsubscribe();
    visible.clear();
  }
});

test("turning the page clears a failure without losing other answers", () => {
  const tea = original.questions![0];
  const request = {
    ...original,
    questions: [
      tea,
      { ...tea, answerKey: "notes", question: "Notes?", options: [] },
    ],
  };
  const visible = questionDraft(request);
  const copy = questionDraft(request);
  try {
    visible.changeAnswer("tea", { selected: ["Green"] });
    visible.setPage(1);
    visible.changeAnswer("notes", { own: true, custom: "No sugar" });
    visible.setError("未发送，请重试。");
    assert.equal(questionError(request, copy.snapshot()), "未发送，请重试。");
    visible.setPage(0);
    assert.equal(copy.snapshot().page, 0);
    assert.equal(questionError(request, copy.snapshot()), null);
    assert.equal(copy.snapshot().answers.notes.custom, "No sugar");
    assert.deepEqual(copy.snapshot().answers.tea.selected, ["Green"]);
    visible.setError("未发送，请重试。");
    visible.clear();
    assert.equal(questionError(request, copy.snapshot()), null);
  } finally {
    visible.clear();
  }
});
