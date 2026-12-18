import type { Approval } from "@agent-hud/protocol";

/** An indexed Windows form has a dedicated native identity. The number
 * and order of pages, keys and labels is also checked again at submission. */
export function canLocateQuestion(r: Approval) {
  const questions = r.questions;
  return !!(
    r.kind === "question" &&
    r.source === "codex" &&
    r.toolName === "request_user_input_async" &&
    r.id.startsWith("codex-rollout-question:") &&
    r.sessionId?.trim() &&
    r.answersQuestion === false &&
    r.answerFix === "locateCodexQuestion" &&
    questions?.length &&
    (questions.length === 1 || r.id.endsWith(":form")) &&
    new Set(questions.map((q) => q.answerKey)).size === questions.length &&
    new Set(questions.map((q) => q.question)).size === questions.length &&
    questions.every(
      (q) =>
        q.answerKey &&
        q.question.trim() &&
        !q.multiSelect &&
        q.options.every((o) => o.label.trim()) &&
        new Set(q.options.map((o) => o.label)).size === q.options.length,
    )
  );
}

export function sameQuestion(a: Approval, b: Approval) {
  return (
    a.id === b.id &&
    a.sessionId === b.sessionId &&
    a.source === b.source &&
    a.kind === b.kind &&
    a.toolName === b.toolName &&
    a.questions?.length === b.questions?.length &&
    !!a.questions?.every((q, i) => {
      const other = b.questions?.[i];
      return (
        !!other &&
        q.id === other.id &&
        q.answerKey === other.answerKey &&
        q.header === other.header &&
        q.question === other.question &&
        q.multiSelect === other.multiSelect &&
        q.options.length === other.options.length &&
        q.options.every(
          (o, n) =>
            o.label === other.options[n]?.label &&
            o.description === other.options[n].description,
        )
      );
    })
  );
}

type Result =
  | "ready"
  | "verified"
  | "cancelled"
  | "changed"
  | "timeout"
  | "openFailed"
  | { error: string };

// A click can start one read-only, card-scoped probe. The original passive
// route remains available to older hosts. Only a caller can submit an answer.
export function questionCheck(
  original: Approval,
  timeoutMs = 12_000,
  probe?: (
    id: string,
    session: string,
    key: string,
    afterOpen?: boolean,
  ) => Promise<Approval>,
  openOriginal?: (
    target: { id: string; source: string },
    options: { clientOnly: true },
  ) => void | Promise<boolean | void>,
) {
  let finish: (result: Result) => void;
  let settled = false;
  const result = new Promise<Result>((resolve) => {
    finish = resolve;
  });
  const done = (value: Result) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    finish(value);
  };
  const timer = setTimeout(() => done("timeout"), timeoutMs);
  if (openOriginal && (!probe || !canLocateQuestion(original))) {
    done("changed");
  } else if (probe && canLocateQuestion(original)) {
    const args = [
      original.id,
      original.sessionId!,
      original.questions![0].answerKey,
    ] as const;
    void Promise.resolve().then(async () => {
      if (settled) return;
      if (openOriginal) {
        // The ordinary Return button parks the card. Here the user chose
        // to keep it active for one cancellable check of its own session.
        try {
          const opened = await openOriginal(
            { id: original.sessionId!, source: original.source },
            { clientOnly: true },
          );
          if (opened !== true) return done("openFailed");
        } catch {
          return done("openFailed");
        }
        if (settled) return;
      }
      try {
        const verified = await (openOriginal
          ? probe(...args, true)
          : probe(...args));
        done(
          sameQuestion(original, verified) && verified.answersQuestion === true
            ? "verified"
            : "changed",
        );
      } catch (reason) {
        done({ error: typeof reason === "string" ? reason : "" });
      }
    });
  }
  return {
    result,
    cancel: () => done("cancelled"),
    update(next: Approval) {
      if (!sameQuestion(original, next)) return done("changed");
      if (next.answersQuestion === true) {
        if (!probe && !openOriginal) done("ready");
      } else if (!canLocateQuestion(next)) done("changed");
    },
  };
}
