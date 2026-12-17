import { useEffect, useRef, useState } from "react";
import type { SessionsResponse } from "@agent-hud/protocol";
import { readJSON, storageKeys } from "./storage-keys.ts";
import { tokenKindOrder } from "./sessions.ts";
import {
  workspaceStates,
  unassigned,
  type WorkspaceFilters,
} from "../sessions/workspace-filters.ts";

const all = "__all__";
const name = (v: unknown, fallback = "") =>
  typeof v === "string" &&
  v.trim() &&
  v.length <= 2048 &&
  !/[\u0000-\u001f]/.test(v)
    ? v
    : fallback;
const names = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length && v.length <= 128 && v.every((s) => name(s))
    ? [...new Set<string>(v)]
    : null;
function state(v: unknown): WorkspaceFilters["state"] {
  return workspaceStates.find((s) => s === v) ?? "all";
}
// Only layout fields can cross a close/reopen. Never store a whole filter,
// a selected conversation, search input, or the contents of a draft.
export function layout(raw: unknown) {
  const value = (raw ?? {}) as Record<string, unknown>;
  const kinds = tokenKindOrder.filter(
    (k) => Array.isArray(value.kinds) && value.kinds.includes(k),
  );
  return {
    tab:
      value.tab === "workspace" || value.tab === "sessions"
        ? value.tab
        : "tokens",
    workspaceProject: name(value.workspaceProject),
    workspaceState: state(value.workspaceState),
    watchOpen: value.watchOpen !== false,
    arrangement:
      value.arrangement === "active" ? ("active" as const) : ("day" as const),
    recordProject: name(value.recordProject, all),
    source: name(value.source, all),
    recordState: state(value.recordState),
    providers: names(value.providers),
    models: names(value.models),
    kinds: kinds.length
      ? kinds
      : tokenKindOrder.filter((k) => k !== "cacheRead"),
  };
}
export const readLayout = (live: boolean) =>
  layout(live ? readJSON(storageKeys.statisticsLayout) : null);
export function saveLayout(next: Partial<ReturnType<typeof layout>>) {
  try {
    localStorage.setItem(
      storageKeys.statisticsLayout,
      JSON.stringify(layout({ ...readLayout(true), ...next })),
    );
  } catch {
    /* Keep in-window state when storage is unavailable. */
  }
}
export function useUsageLayout(live: boolean) {
  const [saved] = useState(() => readLayout(live));
  const [providers, setProviders] = useState(saved.providers);
  const [models, setModels] = useState(saved.models);
  const [selectedKinds, setKinds] = useState(saved.kinds);
  useEffect(() => {
    if (live) saveLayout({ providers, models, kinds: selectedKinds });
  }, [live, providers, models, selectedKinds]);
  return {
    providers,
    setProviders,
    models,
    setModels,
    selectedKinds,
    setKinds,
  };
}
// Validate restored filters only on the first complete response. A subsequent
// project move must leave the user's live filter and draft untouched.
export function useRestoredProject(
  page: SessionsResponse | null,
  ready: boolean,
  project: string,
  clear: () => void,
  source?: string,
  clearSource?: () => void,
) {
  const initial = useRef({ project, source });
  const checked = useRef(false);
  useEffect(() => {
    if (checked.current || !ready || !page || !page.projects.length) return;
    checked.current = true;
    if (
      project === initial.current.project &&
      project &&
      project !== all &&
      !page.projects.includes(project === unassigned ? null : project)
    )
      clear();
    if (
      source === initial.current.source &&
      source &&
      source !== all &&
      page.sources.length &&
      !page.sources.includes(source)
    )
      clearSource?.();
  });
}
