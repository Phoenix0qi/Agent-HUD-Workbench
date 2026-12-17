import { useEffect, useState } from "react";
import { readLayout, saveLayout } from "../lib/statistics-layout.ts";
import { sessionKey, type SessionPin } from "@agent-hud/hud/session-pins";
import type { Session, SessionsQuery } from "@agent-hud/protocol";

const storageKey = "agenthud.workbench.watch";
export const watchLimit = 4;

export function readWatchList(raw: string | null): SessionPin[] {
  const list = new Map<string, SessionPin>();
  try {
    const saved: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(saved)) {
      for (const row of saved) {
        if (
          typeof row?.id !== "string" ||
          !row.id.trim() ||
          typeof row?.source !== "string" ||
          !row.source.trim()
        )
          continue;
        list.set(sessionKey(row), { source: row.source, id: row.id });
        if (list.size >= watchLimit) break;
      }
    }
  } catch {
    /* A damaged preference does not block the workspace. */
  }
  return [...list.values()];
}

function load() {
  try {
    return readWatchList(localStorage.getItem(storageKey));
  } catch {
    return [];
  }
}

export function toggleWatch(list: SessionPin[], { source, id }: SessionPin) {
  if (!source.trim() || !id.trim()) return list;
  const key = sessionKey({ source, id });
  const without = list.filter((row) => sessionKey(row) !== key);
  if (without.length !== list.length) return without;
  return list.length >= watchLimit ? list : [...list, { source, id }];
}

export function useWatchList(live: boolean) {
  const [list, setList] = useState(load);
  const [open, setOpen] = useState(() => readLayout(live).watchOpen);
  useEffect(() => {
    if (live) saveLayout({ watchOpen: open });
  }, [live, open]);
  useEffect(() => {
    const sync = ({ key }: StorageEvent) => {
      if (key === null || key === storageKey) setList(load());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function toggle(row: SessionPin) {
    const next = toggleWatch(list, row);
    if (next.length > list.length) setOpen(true);
    setList(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      /* The current window can still manage its slots. */
    }
  }
  return { list, open, setOpen, toggle };
}
export type WatchList = ReturnType<typeof useWatchList>;

// One tiny query for all missing rows, independent of project, search and
// status filters. No transcript reads or per-session polling.
export function watchQuery(list: SessionPin[], known: Session[]) {
  const keys = new Set(known.map(sessionKey));
  const missing = list.filter((row) => !keys.has(sessionKey(row)));
  return {
    scope: "all",
    pinnedSessions: missing,
    limit: 1,
    offset: 0,
    includeTitleHints: false,
  } satisfies SessionsQuery;
}
