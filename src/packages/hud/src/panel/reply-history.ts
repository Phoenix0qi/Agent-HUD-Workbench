import { useSyncExternalStore } from "react";
import { clientReads, completionTurns } from "./client-reads.ts";
import { createDesktopReads } from "./desktop-reads.ts";
import type { IslandEvent, Session } from "@agent-hud/protocol";
import { sessionKey, type SessionPin } from "./session-pins.ts";

import {
  activity,
  day,
  encodeReceipt,
  item,
  prefix,
  same,
  sameAction,
  type Receipt,
} from "./reply-receipt.ts";
import {
  createCodexMarks,
  codexStates,
  followsCodexRead,
} from "./codex-read-marks.ts";
export type { Receipt } from "./reply-receipt.ts";
export { reviewUnread, type CodexReadWriter } from "./codex-read-marks.ts";
function active(r: Receipt, now: number) {
  if (Math.max(r.at, activity(r)) > now + 60_000) return false;
  return r.seen
    ? activity(r) > now - day
    : r.markedAt !== undefined || r.at > now - 30 * day;
}

// For a manually tracked conversation with no known completion, ignore
// backlog that predates the flag. New turns still use the real event time.
function covers(row: Receipt | undefined, at: number) {
  return row && (row.at >= at || (row.at === 0 && activity(row) > at));
}

export function createHistory(store?: Storage, clock: () => number = Date.now) {
  const listeners = new Set<() => void>();
  const desktop = createDesktopReads();
  let rows: Receipt[] = [];
  let visible: Receipt[] = [];
  const read = () => visible;
  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  };

  function stored(key: string) {
    try {
      if (store) return item(key, store.getItem(key));
    } catch {
      /* Keep using this window's copy. */
    }
  }
  function persist(row: Receipt, remove: boolean) {
    if (!store) return;
    const key = prefix + sessionKey(row);
    try {
      if (remove) {
        // Expiry in an older tab must not erase a newer completion or mark.
        if (same(stored(key), row)) store.removeItem(key);
      } else {
        store.setItem(key, encodeReceipt(row));
      }
    } catch {
      /* Keep using this window's copy. */
    }
  }
  function publish(next: Receipt[], now: number, writes?: Set<Receipt>) {
    next.sort(
      (a, b) =>
        activity(b) - activity(a) || sessionKey(a).localeCompare(sessionKey(b)),
    );
    const keep: Receipt[] = [];
    // Keep 120 review actions, but count a simultaneous project sweep once.
    // Dropping the end of a sweep would re-light older replies on the next poll.
    let readSlots = 120,
      maxRead = 420,
      unreadSlots = 300;
    let lastAction: number | undefined;
    for (const r of next) {
      const repeated = r.markedAt !== undefined && lastAction === r.markedAt;
      const keepRow =
        active(r, now) &&
        (r.seen
          ? maxRead-- > 0 && (repeated || readSlots-- > 0)
          : unreadSlots-- > 0);
      if (keepRow) {
        if (r.seen) lastAction = r.markedAt;
        keep.push(r);
        if (writes?.has(r)) persist(r, false);
      } else persist(r, true);
    }
    rows = keep;
    const view = desktop.project(rows);
    if (
      view.length === visible.length &&
      view.every((r, i) => same(r, visible[i]))
    )
      return;
    visible = view;
    listeners.forEach((fn) => fn());
  }
  function reload() {
    if (!store) return;
    try {
      const list: Receipt[] = [];
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (!key?.startsWith(prefix)) continue;
        const r = item(key, store.getItem(key));
        if (r) list.push(r);
      }
      publish(list, clock());
    } catch {
      /* Storage unavailable. */
    }
  }
  function sync(key: string | null) {
    if (key === null) return reload();
    if (!store || !key.startsWith(prefix)) return;
    try {
      const r = item(key, store.getItem(key));
      const next = rows.filter((v) => prefix + sessionKey(v) !== key);
      if (r) next.push(r);
      publish(next, clock());
    } catch {
      /* Ignore inaccessible storage. */
    }
  }
  function collect(
    events: readonly IslandEvent[],
    sessions: readonly Session[] = [],
    unreadIds?: readonly string[],
    desktopIds?: readonly string[],
  ) {
    // Timer-only expiry passes no snapshot and must retain sidebar state.
    if (arguments.length > 1) desktop.update(sessions, unreadIds, desktopIds);
    const now = clock();
    const byKey = new Map(rows.map((r) => [sessionKey(r), r]));
    const writes = new Set<Receipt>();
    for (const e of events) {
      if (e.kind !== "completion" || !e.sessionId?.trim() || !e.source?.trim())
        continue;
      const at = Date.parse(e.at);
      // Never recreate old events once their reviewed records expire.
      if (!Number.isSafeInteger(at) || at <= now - day || at > now + 60_000)
        continue;
      const r = { source: e.source, id: e.sessionId, at, seen: false };
      const key = sessionKey(r);
      if (covers(byKey.get(key), at)) continue;
      const disk = stored(prefix + key);
      if (disk && covers(disk, at)) {
        byKey.set(key, disk);
        continue;
      }
      byKey.set(key, r);
      writes.add(r);
    }
    if (sessions.length) {
      const matches = clientReads(sessions);
      const turns = completionTurns(events);
      const states = codexStates(sessions);
      for (const [key, row] of byKey) {
        if (desktop.covers(row)) continue;
        const manual = row.markedAt !== undefined;
        const read = manual
          ? followsCodexRead(row, states.get(row.id))
          : matches(row.source, row.id, row.at, turns.get(key + ":" + row.at));
        if (!read) continue;
        const disk = stored(prefix + key);
        if (
          disk &&
          (manual
            ? !same(disk, row)
            : disk.at > row.at ||
              (disk.at === row.at && disk.markedAt !== undefined))
        ) {
          byKey.set(key, disk);
          continue;
        }
        if (row.seen) continue;
        const seen = { ...row, seen: true };
        delete seen.codex;
        byKey.set(key, seen);
        writes.add(seen);
      }
    }
    publish([...byKey.values()], now, writes);
  }
  function setSeen(
    { source, id }: SessionPin,
    seen: boolean,
    // A menu opened before the first receipt must compare against absence.
    // Omitted expectations retain the immediate-action behavior.
    expected?: Receipt | null,
  ) {
    if (!source?.trim() || !id?.trim()) return;
    const key = sessionKey({ source, id });
    const local = rows.find((r) => sessionKey(r) === key);
    const disk = stored(prefix + key);
    const raw = disk ?? local;
    const current = desktop.display({ source, id }, raw);
    const rendered =
      expected === undefined
        ? desktop.display({ source, id }, local)
        : expected;
    if (!sameAction(rendered ?? undefined, current)) {
      sync(prefix + key);
      return;
    }
    if (current?.pendingRead !== undefined) {
      if (seen === current.pendingRead) return;
    } else {
      if (seen && (!current || current.seen)) return;
      if (!seen && current?.markedAt && !current.seen) return;
    }
    const now = clock();
    const row = {
      source,
      id,
      seen,
      at: current?.at ?? 0,
      markedAt: Math.max(now, (current?.markedAt ?? 0) + 1),
    };
    const next = rows.filter((r) => r !== local);
    next.push(row);
    persist(row, false);
    publish(next, now);
    return { row, prior: current?.codex };
  }
  const manualActions = createCodexMarks(
    setSeen,
    (row) => {
      const disk = stored(prefix + sessionKey(row));
      return rows.some((r) => same(r, row)) && (!disk || same(row, disk));
    },
    (row, codex) => {
      const confirmed = { ...row, codex };
      desktop.confirm(confirmed);
      publish(
        rows.map((r) => (same(r, row) ? confirmed : r)),
        clock(),
        new Set([confirmed]),
      );
    },
  );
  // One local publication for the entire operation. Comparing with both the
  // original snapshot and storage protects newer replies from another webview,
  // even while its "storage" event is still queued. Undo has the same guard.
  function markBatch(expected: readonly Receipt[]) {
    const snapshot = new Map(
      expected.filter((r) => !r.seen).map((r) => [sessionKey(r), r]),
    );
    const now = clock();
    const markedAt = Math.max(now, ...rows.map((r) => (r.markedAt ?? 0) + 1));
    const changes = new Map<string, { before: Receipt; after: Receipt }>();
    const next = rows.map((r) => {
      const key = sessionKey(r);
      if (!same(snapshot.get(key), r)) return r;
      const current = stored(prefix + key) ?? r;
      if (!same(current, r)) return current;
      const after = { ...r, seen: true, markedAt };
      delete after.codex;
      changes.set(key, { before: r, after });
      return after;
    });
    publish(next, now, new Set([...changes.values()].map((v) => v.after)));
    return {
      count: changes.size,
      undo() {
        const writes = new Set<Receipt>();
        const reverted = rows.map((r) => {
          const key = sessionKey(r);
          const change = changes.get(key);
          if (!change || !same(change.after, r)) return r;
          const current = stored(prefix + key) ?? r;
          if (!same(current, r)) return current;
          writes.add(change.before);
          return change.before;
        });
        changes.clear();
        publish(reverted, clock(), writes);
      },
    };
  }
  function mark(receipt: Receipt) {
    setSeen(receipt, !receipt.seen, receipt);
  }
  reload();
  return {
    read,
    subscribe,
    collect,
    sync,
    mark,
    setSeen,
    markBatch,
    manualActions,
  };
}
function storage() {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}
export const replyHistory = createHistory(storage());

if (typeof window !== "undefined") {
  // A sweep issues one storage event per row in each peer window. Group them
  // into a single refresh rather than repeatedly sorting and painting the list.
  let changed: string | null | undefined;
  window.addEventListener("storage", (e) => {
    if (e.key !== null && !e.key.startsWith(prefix)) return;
    if (changed === undefined) {
      changed = e.key;
      setTimeout(() => {
        replyHistory.sync(changed ?? null);
        changed = undefined;
      }, 12);
    } else if (changed !== e.key) changed = null;
  });
}
export function useReceipts() {
  return useSyncExternalStore(replyHistory.subscribe, replyHistory.read);
}
