import { useSyncExternalStore } from "react";
import { clientReads, completionTurns } from "./client-reads.ts";
import type { IslandEvent, Session } from "@agent-hud/protocol";
import { sessionKey, type SessionPin } from "./session-pins.ts";

// "at" is only an actual completion (zero if none). A manual review flag
// must not look like a new completion and supersede a scheduled reminder.
export type Receipt = SessionPin & {
  at: number;
  seen: boolean;
  markedAt?: number;
};
const prefix = "agenthud.workbench.receipt.";
const day = 86_400_000;
const activity = (r: Receipt) => r.markedAt ?? r.at;

function same(a: Receipt | undefined, b: Receipt | undefined) {
  return (
    a === b ||
    !!(
      a &&
      b &&
      a.source === b.source &&
      a.id === b.id &&
      a.at === b.at &&
      a.seen === b.seen &&
      a.markedAt === b.markedAt
    )
  );
}

// Keep reading the previous signed timestamps. Manual actions store two
// timestamps under the same key, never a session object, title or message.
function item(key: string, value: string | null): Receipt | undefined {
  if (!key.startsWith(prefix) || !value) return;
  try {
    const pair = JSON.parse(key.slice(prefix.length));
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      !pair.every((v) => typeof v === "string" && v.trim())
    )
      return;
    const [source, id] = pair;
    if (prefix + sessionKey({ source, id }) !== key) return;
    const raw = JSON.parse(value);
    if (Number.isSafeInteger(raw) && raw !== 0)
      return { source, id, at: Math.abs(raw), seen: raw < 0 };
    if (
      !Array.isArray(raw) ||
      raw.length !== 2 ||
      !raw.every(Number.isSafeInteger) ||
      raw[0] < 0 ||
      !raw[1]
    )
      return;
    return {
      source,
      id,
      at: raw[0],
      seen: raw[1] < 0,
      markedAt: Math.abs(raw[1]),
    };
  } catch {
    /* Ignore damaged records. */
  }
}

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
  let rows: Receipt[] = [];
  const read = () => rows;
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
        const signed = row.seen ? -activity(row) : activity(row);
        store.setItem(
          key,
          row.markedAt === undefined
            ? String(signed)
            : JSON.stringify([row.at, signed]),
        );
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
    if (keep.length === rows.length && keep.every((r, i) => same(r, rows[i])))
      return;
    rows = keep;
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
  ) {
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
      for (const [key, row] of byKey) {
        if (
          row.markedAt !== undefined ||
          !matches(row.source, row.id, row.at, turns.get(key + ":" + row.at))
        )
          continue;
        const disk = stored(prefix + key);
        if (
          disk &&
          (disk.at > row.at ||
            (disk.at === row.at && disk.markedAt !== undefined))
        ) {
          byKey.set(key, disk);
          continue;
        }
        if (row.seen) continue;
        const seen = { ...row, seen: true };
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
    const current = disk ?? local;
    if (!same(expected === null ? undefined : (expected ?? local), current)) {
      sync(prefix + key);
      return;
    }
    if (seen && (!current || current.seen)) return;
    if (!seen && current?.markedAt && !current.seen) return;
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
  }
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
  return { read, subscribe, collect, sync, mark, setSeen, markBatch };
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
