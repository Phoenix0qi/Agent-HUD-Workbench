import { startupLayout } from "./workbench-preset.ts";
import { useSyncExternalStore } from "react";
import type { InlineSessionSelection } from "./inline-session-state.ts";
import type { AgentFocus } from "./session-filters";
import type { SessionPin } from "./session-pins";

export type SessionFilter =
  "all" | "waiting" | "running" | "unread" | "dispatch";

// Filtered results start open even if the ordinary list has been folded.
// The default applies to subsequent pages as well as the current page.
const openResults = {
  collapsed: false,
  except: new Set<string>(),
  pins: false,
};
const initial = {
  filter: "all" as SessionFilter,
  search: "",
  draft: "",
  open: false,
  allTime: true,
  browseAll: false,
  focus: null as AgentFocus | null,
  pinsCollapsed: false,
  folds: openResults,
  locate: undefined as (SessionPin & { serial: number }) | undefined,
};
let current = startupLayout
  ? {
      ...initial,
      filter: startupLayout.filter,
      browseAll: startupLayout.browseAll,
      pinsCollapsed: startupLayout.pinsCollapsed,
    }
  : initial;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// The visible HUD, its sizing copy, and a remounted pane after opening a
// chat need the same result set. Search terms stay in this window only.
export const getSessionFind = () => current;
export function useSessionFind(enabled: boolean) {
  return useSyncExternalStore(subscribe, () => (enabled ? current : initial));
}

export function setSessionFind(patch: Partial<typeof initial>) {
  // Any deliberate filter change takes precedence over a temporary reveal.
  if (current.locate) {
    beforeLocate = undefined;
    current = { ...current, locate: undefined };
  }
  if (patch.search !== undefined) {
    clearTimeout(timer);
    patch = { ...patch, draft: patch.search };
  }
  const next = { ...current, ...patch };
  if (
    next.search !== current.search ||
    next.filter !== current.filter ||
    next.focus !== current.focus ||
    next.allTime !== current.allTime ||
    next.browseAll !== current.browseAll
  )
    next.folds = openResults;
  if (next.filter !== "dispatch") interrupted = null;
  current = next;
  listeners.forEach((listener) => listener());
}

export function foldList(filtered: boolean, collapsed: boolean) {
  setSessionFind(
    filtered
      ? { folds: { collapsed, except: new Set<string>(), pins: collapsed } }
      : { pinsCollapsed: collapsed },
  );
}

export function foldPins(filtered: boolean, collapsed: boolean) {
  setSessionFind(
    filtered
      ? { folds: { ...current.folds, pins: collapsed } }
      : { pinsCollapsed: collapsed },
  );
}

export function revealNewPin() {
  if (current.pinsCollapsed || current.folds.pins)
    setSessionFind({
      pinsCollapsed: false,
      folds: { ...current.folds, pins: false },
    });
}

export function toggleResultGroup(key: string) {
  const except = new Set(current.folds.except);
  if (except.has(key)) except.delete(key);
  else except.add(key);
  setSessionFind({ folds: { ...current.folds, except } });
}

// Keep unfinished IME text and short bursts of typing out of the index.
let timer: ReturnType<typeof setTimeout> | undefined;
export function editSessionSearch(draft: string, composing: boolean) {
  clearTimeout(timer);
  if (!draft || draft === current.search)
    return setSessionFind({ search: draft });
  setSessionFind({ draft });
  if (!composing)
    timer = setTimeout(() => setSessionFind({ search: draft }), 125);
}

// Keep the return destination and the user's original search in this window
// while the HUD closes/reopens. A normal filter click discards this shortcut.
let interrupted: {
  find: typeof initial;
  session: InlineSessionSelection | null;
} | null = null;
export function enterDispatch(session: InlineSessionSelection | null) {
  finishLocating();
  interrupted = { find: current, session };
  setSessionFind({ filter: "dispatch" });
}
export function interruptedSession() {
  return interrupted?.session;
}
export function leaveDispatch() {
  const before = interrupted?.find;
  setSessionFind(
    before ? { ...before, search: before.draft } : { filter: "all" },
  );
}

let beforeLocate: typeof initial | undefined;
let serial = 0;

// Reveal the actual project in this webview without changing saved panels,
// pinned sessions or the user's previous search and dispatch view.
export function isLocated(target: SessionPin | undefined, row: SessionPin) {
  return target?.source === row.source && target?.id === row.id;
}
export function locateSession({ source, id }: SessionPin) {
  if (!source.trim() || !id.trim()) return;
  clearTimeout(timer);
  beforeLocate ??= { ...current, search: current.draft };
  current = {
    ...initial,
    browseAll: current.browseAll,
    pinsCollapsed: current.pinsCollapsed,
    locate: { source, id, serial: ++serial },
  };
  listeners.forEach((listener) => listener());
}

export function finishLocating(next?: SessionPin) {
  const target = current.locate;
  if (!target || !beforeLocate) return;
  if (next && next.id === target.id && next.source === target.source) return;
  current = beforeLocate;
  beforeLocate = undefined;
  listeners.forEach((listener) => listener());
}
