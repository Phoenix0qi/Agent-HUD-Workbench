import type { Session } from "@agent-hud/protocol";
import { same, type Receipt } from "./reply-receipt.ts";
import type { SessionPin } from "./session-pins.ts";

// The readState RPC acknowledges a receipt before Desktop has refreshed
// its sidebar. Keep the gesture reversible without predicting the next dot.
export function willMarkRead(receipt?: Receipt) {
  return receipt?.pendingRead === undefined
    ? receipt?.seen === false
    : !receipt.pendingRead;
}

export function createDesktopReads() {
  let scope = new Set<string>();
  let unread = new Set<string>();
  const waiting = new Map<string, Receipt>();
  function update(
    sessions: readonly Session[],
    ids?: readonly string[],
    desktopIds?: readonly string[],
  ) {
    unread = new Set(ids);
    scope = new Set(desktopIds ?? ids);
    for (const session of sessions) {
      if (
        session.source !== "codex" ||
        session.codexDesktopUnread === undefined
      )
        continue;
      scope.add(session.id);
      if (session.codexDesktopUnread) unread.add(session.id);
      else unread.delete(session.id);
    }
    for (const [id, pending] of waiting) {
      if (!scope.has(id) || unread.has(id) !== pending.seen) waiting.delete(id);
    }
  }
  function covers(s: SessionPin) {
    return s.source === "codex" && scope.has(s.id);
  }
  function confirm(row: Receipt) {
    if (covers(row) && unread.has(row.id) === row.seen)
      waiting.set(row.id, row);
    else waiting.delete(row.id);
  }
  function display(s: SessionPin, raw?: Receipt): Receipt | undefined {
    if (!covers(s)) return raw;
    const seen = !unread.has(s.id);
    if (!raw)
      return seen ? undefined : { source: "codex", id: s.id, at: 0, seen };
    if (raw.seen === seen) return raw;
    return same(waiting.get(s.id), raw)
      ? { ...raw, seen, pendingRead: raw.seen }
      : { ...raw, seen };
  }
  function project(rows: Receipt[]) {
    const missing = new Set(unread);
    const stale = new Set(waiting.keys());
    const view = rows.map((r) => {
      if (r.source === "codex") missing.delete(r.id);
      if (same(waiting.get(r.id), r)) stale.delete(r.id);
      return display(r, r)!;
    });
    for (const id of stale) waiting.delete(id);
    for (const id of missing) {
      if (scope.has(id)) view.push({ source: "codex", id, at: 0, seen: false });
    }
    return view;
  }
  return { update, covers, display, confirm, project };
}
