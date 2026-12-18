import type { IslandEvent, Session } from "@agent-hud/protocol";
import { sessionKey } from "./session-pins.ts";

// A receipt belongs to a client, conversation and turn. No matching native
// evidence means no action: a foreground window alone is not a read receipt.
export function clientReads(sessions: readonly Session[]) {
  const index = new Map<string, Session | null>();
  for (const row of sessions) {
    const key = sessionKey(row);
    index.set(key, index.has(key) ? null : row);
  }
  return (
    source: string,
    id: string,
    at: number,
    turn?: string,
    allowNewTurn = false,
  ) => {
    const session = index.get(sessionKey({ source, id }));
    const facts = session?.liveFacts;
    if (!facts || !Number.isFinite(at) || at <= 0) return false;
    const started = Date.parse(facts.turnStartedAt ?? "");
    if (
      allowNewTurn &&
      turn &&
      facts.turnId &&
      facts.turnId !== turn &&
      started > at
    )
      return true;
    const seen =
      session?.codexDesktopUnread === undefined
        ? session?.replySeen
        : !session.codexDesktopUnread;
    if (!seen || !facts.endedAt || facts.outcome !== "completed") return false;
    // An older HUD only saved the completion time; keep supporting those
    // records without inferring that unrelated historical events were read.
    return turn ? facts.turnId === turn : Date.parse(facts.endedAt) === at;
  };
}

export function completionTurns(events: readonly IslandEvent[]) {
  const turns = new Map(
    events
      .filter((e) => e.kind === "completion" && e.sessionId)
      .map((e) => [
        sessionKey({ source: e.source, id: e.sessionId! }) +
          ":" +
          Date.parse(e.at),
        e.turnId,
      ]),
  );
  return turns;
}

export function automaticReply(event: IslandEvent) {
  return event.kind === "completion" &&
    event.sessionId &&
    !event.id.startsWith("hud-local:")
    ? sessionKey({ source: event.source, id: event.sessionId })
    : null;
}

export function clearedCards(sessions: readonly Session[]) {
  const match = clientReads(sessions);
  return (e: IslandEvent) =>
    !!automaticReply(e) &&
    match(e.source, e.sessionId!, Date.parse(e.at), e.turnId, true);
}
