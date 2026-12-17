import assert from "node:assert/strict";
import { test } from "node:test";
import type { Approval } from "@agent-hud/protocol";
import {
  answerDecision,
  draftAnswer,
  questionAnswerMode,
  questionDraftId,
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
