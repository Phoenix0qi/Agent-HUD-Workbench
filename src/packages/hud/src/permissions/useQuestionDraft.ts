import { useSyncExternalStore } from "react";
import { drafts, type Draft } from "./question-drafts";

// The visible card and its inert measuring copy must follow the same page.
// A longer second question otherwise pushes Send outside the native surface.
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function publish() {
  for (const listener of listeners) listener();
}
const empty = { answers: {} as Record<string, Draft>, page: 0 };
export function useQuestionDraft(id: string) {
  const snapshot = () => drafts.get(id) ?? empty;
  const current = useSyncExternalStore(subscribe, snapshot);
  return {
    ...current,
    setPage(page: number) {
      drafts.set(id, { ...snapshot(), page });
      publish();
    },
    changeAnswer(key: string, patch: Partial<Draft>) {
      const { answers, page } = snapshot();
      drafts.set(id, {
        answers: {
          ...answers,
          [key]: {
            ...answers[key],
            ...patch,
            selected: patch.selected ?? answers[key]?.selected ?? [],
          },
        },
        page,
      });
      publish();
    },
    clear() {
      drafts.delete(id);
      publish();
    },
  };
}
