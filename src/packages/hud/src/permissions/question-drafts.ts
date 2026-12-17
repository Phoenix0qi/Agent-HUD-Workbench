import type {
  Approval,
  ApprovalQuestion,
  RequestAnswer,
  RequestDecision,
} from "@agent-hud/protocol";

/** A single-choice pick sets the person's typed words aside without erasing them. */
export type Draft = RequestAnswer & { own?: boolean };

export function questionAnswerMode(request: Approval) {
  if (!request.questions?.length) return "client";
  const viaWindow =
    request.source === "codex" &&
    request.id.startsWith("codex-rollout-question:");
  if (request.answersQuestion !== false)
    return viaWindow ? "via-window" : "direct";
  if (
    request.source === "codex" &&
    (viaWindow ||
      request.answerFix === "openCodexQuestion" ||
      request.answerFix === "locateCodexQuestion")
  )
    return "draft";
  return "client";
}

// An empty answer is never a valid submission to a Codex question form.
export function allowsQuestionSkip(request: Approval): boolean {
  return !(
    (request.source === "codex" &&
      (request.toolName === "request_user_input_async" ||
        request.toolName === "hud_ask_user")) ||
    request.answerFix === "openCodexQuestion" ||
    request.answerFix === "locateCodexQuestion"
  );
}

export function draftAnswer(
  value: Draft,
  question?: ApprovalQuestion,
): RequestAnswer {
  const offered =
    question?.options.map((option) => option.label) ?? value.selected;
  const selected = offered.filter((label) => value.selected.includes(label));
  const custom = value.own ? value.custom?.trim() : undefined;
  return { selected, ...(custom ? { custom } : {}) };
}

export function answerDecision(
  drafts: Record<string, Draft>,
  questions: ApprovalQuestion[],
  omitKey?: string,
): RequestDecision {
  const answers: Record<string, RequestAnswer> = Object.create(null);
  // People can start on any page. Keep the original question order on the wire.
  for (const question of questions) {
    const key = question.answerKey;
    if (key === omitKey || !Object.hasOwn(drafts, key)) continue;
    const draft = drafts[key];
    const answer = draftAnswer(draft, question);
    if (answer.selected.length || answer.custom) answers[key] = answer;
  }
  return { kind: "answer", answers };
}

export const drafts = new Map<
  string,
  { answers: Record<string, Draft>; page: number }
>();

export function questionDraftId(request: Approval): string {
  // The same Codex question has a new request ID when its owner connects.
  // Keep the draft only if both the question and its choices are unchanged.
  if (
    request.source === "codex" &&
    request.sessionId &&
    request.toolName === "request_user_input_async" &&
    request.questions?.length
  ) {
    return JSON.stringify([
      "codex",
      request.sessionId,
      ...request.questions.map((q) => [
        q.answerKey,
        q.question,
        q.multiSelect,
        q.options.map((o) => o.label),
      ]),
    ]);
  }
  return JSON.stringify([
    request.source,
    request.sessionId,
    request.id,
    request.questions,
  ]);
}
