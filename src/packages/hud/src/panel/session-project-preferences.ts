import { useSyncExternalStore } from "react";

export const DEFAULT_PROJECT_LIMIT = 3;
export const PROJECT_PAGE_SIZE = 20;
const prefix = "agenthud.workbench.project-view.";

export type ProjectView = { limit: number; extra: number; collapsed: boolean };
export type ProjectPreferences = ReadonlyMap<string, ProjectView>;
export const defaultView: Readonly<ProjectView> = {
  limit: DEFAULT_PROJECT_LIMIT,
  extra: 0,
  collapsed: false,
};

// Numeric keyboard, pasted values and Chinese full-width digits share one parser.
export function previewCount(text: string): number | undefined {
  const clean = text
    .trim()
    .replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xff10));
  if (!/^\d+$/.test(clean)) return;
  const limit = Number(clean);
  return Number.isSafeInteger(limit) && limit > 0 ? limit : undefined;
}

function decode(raw: string | null): ProjectView | null {
  try {
    const value = JSON.parse(raw ?? "null");
    if (!value || typeof value !== "object") return null;
    return {
      limit:
        Number.isSafeInteger(value.limit) && value.limit > 0
          ? value.limit
          : DEFAULT_PROJECT_LIMIT,
      extra:
        Number.isSafeInteger(value.extra) && value.extra > 0 ? value.extra : 0,
      collapsed: value.collapsed === true,
    };
  } catch {
    return null;
  }
}

// Each project has its own storage entry so changes from different HUDs
// do not overwrite preferences for another project.
function readPreferences(): Map<string, ProjectView> {
  const values = new Map<string, ProjectView>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i);
      if (!name?.startsWith(prefix)) continue;
      const view = decode(localStorage.getItem(name));
      if (view) values.set(name.slice(prefix.length), view);
    }
  } catch {
    // The panel still works in memory when browser storage is unavailable.
  }
  return values;
}

let preferences: ProjectPreferences = readPreferences();
const listeners = new Set<() => void>();
const publish = (next: ProjectPreferences) => {
  preferences = next;
  listeners.forEach((listener) => listener());
};
if (typeof window !== "undefined")
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key.startsWith(prefix))
      publish(readPreferences());
  });

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const getProjectPreferences = () => preferences;
export function useProjectPreferences() {
  return useSyncExternalStore(subscribe, getProjectPreferences);
}

export function updateProjectView(key: string, patch: Partial<ProjectView>) {
  updateViews([[key, patch]]);
}

// Publish once, so the panel and its measuring copy never see a succession
// of partially collapsed lists and the native index receives a single query.
function updateViews(patches: Iterable<[string, Partial<ProjectView>]>) {
  const next = new Map(preferences);
  let changed = false;
  for (const [key, patch] of patches) {
    const before = preferences.get(key) ?? defaultView;
    const view = { ...before, ...patch };
    if (
      before.limit === view.limit &&
      before.extra === view.extra &&
      before.collapsed === view.collapsed
    )
      continue;
    changed = true;
    const reset =
      view.limit === DEFAULT_PROJECT_LIMIT && !view.extra && !view.collapsed;
    if (reset) next.delete(key);
    else next.set(key, view);
    try {
      if (reset) localStorage.removeItem(prefix + key);
      else localStorage.setItem(prefix + key, JSON.stringify(view));
    } catch {
      // Keep the visible panel and its measuring copy in sync in memory.
    }
  }
  if (changed) publish(next);
}

// Expand each project's first extra page without shrinking deeper projects
// or turning a user's chosen preview size into a permanent large default.
export function foldProjects(
  counts: ReadonlyMap<string, number>,
  collapsed: boolean,
) {
  const patches = new Map<string, Partial<ProjectView>>();
  for (const [key, count] of counts) {
    if (count < 1) continue;
    const view = preferences.get(key) ?? defaultView;
    patches.set(key, {
      collapsed,
      extra: collapsed
        ? view.extra
        : Math.max(view.extra, Math.min(PROJECT_PAGE_SIZE, count - view.limit)),
    });
  }
  updateViews(patches);
}

export function projectPreviewLimits(views: ProjectPreferences) {
  const entries: [string, number][] = [];
  for (const [key, view] of views) {
    const limit = view.collapsed ? 1 : view.limit + view.extra;
    if (limit !== DEFAULT_PROJECT_LIMIT) entries.push([key, limit]);
  }
  return entries.length ? Object.fromEntries(entries) : undefined;
}
