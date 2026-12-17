import assert from "node:assert/strict";
import { test } from "node:test";
import type { Approval } from "@agent-hud/protocol";
import {
  canLocateQuestion,
  questionCheck,
  sameQuestion,
} from "../src/permissions/locate-question.ts";
import {
  answerDecision,
  allowsQuestionSkip,
  questionDraftId,
} from "../src/permissions/question-drafts.ts";

const question = {
  id: null,
  answerKey: "pick",
  question: "确认导出？",
  header: null,
  options: ["是", "否"].map((label) => ({ label, description: null })),
  multiSelect: false,
};
const original: Approval = {
  id: "codex-rollout-question:owner:turn:pick",
  source: "codex",
  sessionId: "owner",
  kind: "question",
  title: question.question,
  toolName: "request_user_input_async",
  input: "",
  allowsAlways: false,
  createdAt: "",
  answersQuestion: false,
  answerFix: "locateCodexQuestion",
  questions: [question],
};
const ready = { ...original, answersQuestion: true };

test("Codex confirmation, verified questions and direct HUD prompts cannot be sent empty", () => {
  assert.equal(allowsQuestionSkip(original), false);
  assert.equal(allowsQuestionSkip(ready), false);
  assert.equal(
    allowsQuestionSkip({
      ...ready,
      answerFix: undefined,
      toolName: "hud_ask_user",
    }),
    false,
  );
  assert.equal(
    allowsQuestionSkip({
      ...ready,
      answerFix: undefined,
      source: "claude",
      toolName: "AskUserQuestion",
    }),
    true,
  );
});

test("only a host identified single form may be located", () => {
  assert.ok(canLocateQuestion(original));
  assert.ok(
    canLocateQuestion({
      ...original,
      questions: [{ ...question, options: [] }],
    }),
  );
  const blocked: Partial<Approval>[] = [
    { answersQuestion: true },
    { answerFix: "openCodexQuestion" },
    { kind: "permission" },
    { kind: "plan" },
    { sessionId: null },
    { source: "claude" },
    { toolName: "other" },
    { id: "other" },
    { questions: [] },
    { questions: [question, question] },
    { questions: [{ ...question, multiSelect: true }] },
    {
      questions: [
        { ...question, options: [question.options[0], question.options[0]] },
      ],
    },
  ];
  for (const patch of blocked)
    assert.equal(canLocateQuestion({ ...original, ...patch }), false);
});
test("host verification alone enables the exact form without opening a window", async () => {
  const check = questionCheck(original);
  assert.ok(!("opened" in check));
  check.update(original);
  check.update(ready);
  assert.equal(await check.result, "ready");
});
test("cancellation, lost eligibility and timeout cannot be reversed by a late update", async () => {
  const cancelled = questionCheck(original);
  cancelled.cancel();
  cancelled.update(ready);
  assert.equal(await cancelled.result, "cancelled");
  const revoked = questionCheck(original);
  revoked.update({ ...original, answerFix: "openCodexQuestion" });
  revoked.update(ready);
  assert.equal(await revoked.result, "changed");
  const late = questionCheck(original, 5);
  assert.equal(await late.result, "timeout");
  late.update(ready);
  assert.equal(await late.result, "timeout");
});
test("changes to the owner, form, key, labels or thread revoke the pending action", async () => {
  for (const changed of [
    { source: "other" },
    { sessionId: "B" },
    { id: "new" },
    { questions: [{ ...question, answerKey: "another" }] },
    { questions: [{ ...question, question: "另一道题" }] },
    { questions: [{ ...question, options: [...question.options].reverse() }] },
  ]) {
    const next = { ...ready, ...changed };
    assert.ok(!sameQuestion(original, next));
    const check = questionCheck(original);
    check.update(next);
    assert.equal(await check.result, "changed");
  }
});
test("click probes the live form without waiting on a render; a passive update cannot override it", async () => {
  const called: string[][] = [];
  const check = questionCheck(original, 500, async (...args) => {
    called.push(args);
    return ready;
  });
  assert.equal(await check.result, "verified");
  assert.deepEqual(called, [[original.id, original.sessionId, "pick"]]);
  const denied = questionCheck(original, 500, async () => {
    throw "blocked";
  });
  denied.update(ready);
  assert.deepEqual(await denied.result, { error: "blocked" });
  for (const unsafe of [
    original,
    { ...ready, id: "wrong" },
    { ...ready, sessionId: "other" },
    { ...ready, questions: [] },
  ]) {
    assert.equal(
      await questionCheck(original, 500, async () => unsafe).result,
      "changed",
    );
  }
});
test("cancel, a replacement card and timeouts all win over a late native response", async () => {
  for (const cause of ["cancelled", "changed", "timeout"]) {
    let resolve!: (v: Approval) => void;
    const pending = new Promise<Approval>((cb) => (resolve = cb));
    const check = questionCheck(original, 5, () => pending);
    if (cause === "cancelled") check.cancel();
    if (cause === "changed") check.update({ ...original, id: "new" });
    assert.equal(await check.result, cause);
    resolve(ready);
    assert.equal(await check.result, cause);
  }
});

test("draft transport handoff requires matching contents, never forwards a foreign answer", () => {
  assert.equal(
    questionDraftId(original),
    questionDraftId({ ...ready, id: "owner-ticket" }),
  );
  for (const change of [
    { question: "要删除？" },
    { answerKey: "new" },
    { options: [] },
  ]) {
    assert.notEqual(
      questionDraftId(original),
      questionDraftId({ ...original, questions: [{ ...question, ...change }] }),
    );
  }
  const decision = answerDecision(
    { stale: { selected: ["是"] }, pick: { selected: ["否"] } },
    [question],
  );
  assert.equal(decision.kind, "answer");
  assert.deepEqual(Object.keys(decision.answers), ["pick"]);
  assert.deepEqual(decision.answers.pick.selected, ["否"]);
});

test("a complete Windows form allows a text page before an option, never a stale second page", async () => {
  const first = {
    ...question,
    answerKey: "text",
    question: "文件名？",
    options: [],
  };
  const group = {
    ...original,
    id: original.id + ":form",
    questions: [first, question],
  };
  assert.ok(canLocateQuestion(group));
  assert.ok(!canLocateQuestion({ ...group, id: original.id }));
  assert.ok(
    !canLocateQuestion({
      ...group,
      questions: [first, { ...question, answerKey: first.answerKey }],
    }),
  );
  const old = {
    ...group,
    answersQuestion: true,
    questions: [first, { ...question, question: "已换题" }],
  };
  assert.equal(
    await questionCheck(group, 100, async () => old).result,
    "changed",
  );
  const decision = answerDecision(
    {
      pick: { selected: ["是"] },
      text: { own: true, custom: " 文档 ", selected: [] },
    },
    group.questions,
  );
  assert.equal(decision.kind, "answer");
  if (decision.kind === "answer") {
    assert.deepEqual(Object.keys(decision.answers), ["text", "pick"]);
    assert.equal(decision.answers.text.custom, "文档");
  }
});
