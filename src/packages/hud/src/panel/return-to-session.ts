import type { IslandEvent, Session } from "@agent-hud/protocol";
import {
  getInlineSessionSelection,
  openInlineSession,
  type InlineSessionSelection,
} from "./inline-session-state.ts";
import { locateSession } from "./session-find.ts";
import { holdForReminder, isPanelManuallyLocked } from "./workbench-layout.ts";
import { replyHistory, reviewUnread } from "./reply-history.ts";

let arrival = 0;

// The original window can finish opening after another preview or lock change.
export function shouldCloseAfterReturn(
  target: Extract<InlineSessionSelection, { kind: "session" }>,
) {
  const selected = getInlineSessionSelection();
  return (
    selected?.kind === "session" &&
    selected.source === target.source &&
    selected.id === target.id &&
    selected.arrival === target.arrival &&
    !isPanelManuallyLocked()
  );
}

// A completion can outlive the short snapshot. Open only by source and ID.
// Never infer an ID from a label, folder, current client or selected row.
export function returnToSession(
  event: IslandEvent,
  sessions: readonly Session[],
  fallback: string,
  manual?: ReturnType<typeof replyHistory.manualActions>,
) {
  const { source, sessionId: id } = event;
  if (event.kind !== "completion" || !id?.trim() || !source.trim())
    return false;
  const session = sessions.find((s) => s.id === id && s.source === source);
  const pin = { source, id };
  holdForReminder();
  // Opening the same session twice must still return to its latest page.
  // The input and local draft are keyed by the session, not this page.
  openInlineSession(
    session ?? { ...pin, title: fallback, cwd: event.cwd },
    ++arrival,
  );
  locateSession(pin);
  // An older reminder must never mark a newer reply (or a manual flag) read.
  const receipt = replyHistory
    .read()
    .find((r) => r.id === id && r.source === source);
  if (
    receipt &&
    !receipt.seen &&
    !receipt.markedAt &&
    !event.id.startsWith("hud-local:") &&
    receipt.at === Date.parse(event.at) &&
    (!event.turnId ||
      !session?.liveFacts?.turnId ||
      event.turnId === session.liveFacts.turnId)
  ) {
    // A parked notification may no longer have a matching live session.
    if (manual && session) void reviewUnread(manual, session, receipt);
    else replyHistory.setSeen(pin, true, receipt);
  }
  return true;
}
