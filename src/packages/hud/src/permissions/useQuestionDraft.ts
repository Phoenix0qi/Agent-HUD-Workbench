import { useSyncExternalStore } from "react";
import type { Approval } from "@agent-hud/protocol";
import {
  questionDraft,
  questionError,
  subscribeDrafts,
} from "./question-drafts";

export function useQuestionDraft(request: Approval) {
  const store = questionDraft(request);
  const draft = useSyncExternalStore(subscribeDrafts, store.snapshot);
  return {
    ...store,
    answers: draft.answers,
    page: draft.page,
    error: questionError(request, draft),
  };
}
