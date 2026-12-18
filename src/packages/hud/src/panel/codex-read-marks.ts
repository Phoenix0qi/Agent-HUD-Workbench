import type { Session, Snapshot } from "@agent-hud/protocol";
import { activity, type Receipt } from "./reply-receipt.ts";
import { sessionKey, type SessionPin } from "./session-pins.ts";
import { willMarkRead } from "./desktop-reads.ts";

type State = NonNullable<Session["codexReadState"]>;
type Revision = NonNullable<Receipt["codex"]>;
export type CodexReadWriter = (
  id: string,
  read: boolean,
  expectedRevision?: string,
) => Promise<Revision & { unread: boolean }>;

export function codexStates(sessions: readonly Session[]) {
  const states = new Map<string, State | null | undefined>();
  for (const s of sessions) {
    if (s.source !== "codex") continue;
    states.set(s.id, states.has(s.id) ? null : s.codexReadState);
  }
  return states;
}

export function followsCodexRead(row: Receipt, state?: State | null) {
  // Neither the snapshot from before our click nor the acknowledgement of
  // our own write can remove a manual flag. Only a later native read can.
  return !!(
    row.source === "codex" &&
    !row.seen &&
    row.codex &&
    state?.unread === false &&
    state.revision &&
    state.revision !== row.codex.revision &&
    state.revision !== row.codex.previousRevision &&
    state.revision !== row.codex.visibleRevision
  );
}

function advance(revision: string | undefined, ack?: Revision) {
  return ack &&
    (!revision ||
      revision === ack.previousRevision ||
      revision === ack.visibleRevision)
    ? ack.revision
    : revision;
}

// Only user gestures call these actions. Collecting replies and replaying
// storage never enqueue a write.
export function createCodexMarks(
  setSeen: (
    s: SessionPin,
    seen: boolean,
    expected: Receipt | null,
  ) => { row: Receipt; prior?: Revision } | undefined,
  current: (row: Receipt) => boolean,
  confirm: (row: Receipt, ack: Revision) => void,
) {
  const pending = new Map<string, Promise<Revision | undefined>>();
  const sending = new Map<string, Receipt>();
  return function actions(
    snapshot: Pick<Snapshot, "mode" | "sessions">,
    write: CodexReadWriter | undefined,
    failed: () => void,
  ) {
    const states = codexStates(snapshot.sessions);
    return function bind(
      session: SessionPin & Pick<Session, "codexReadState">,
      expected?: Receipt,
    ) {
      const { source, id } = session;
      const state = states.get(id);
      const revision = state?.revision ?? session.codexReadState?.revision;
      return async () => {
        const read = willMarkRead(expected);
        const active = sending.get(id);
        if (source === "codex" && active?.seen === read && current(active))
          return;
        const change = setSeen({ source, id }, read, expected ?? null);
        if (!change || source !== "codex" || snapshot.mode !== "live") return;
        if (state === null || !write) return failed();
        const { row, prior } = change;
        const before = pending.get(id);
        const job = (async () => {
          const previous = await before;
          if (!current(row)) return previous;
          try {
            // A fast second click may precede both the prior response and
            // the next snapshot. Chain only through our own known revision.
            const expectedRevision = advance(
              advance(revision, prior),
              previous,
            );
            const result = await write(id, row.seen, expectedRevision);
            if (
              result.unread !== !row.seen ||
              typeof result.revision !== "string" ||
              !result.revision ||
              typeof result.previousRevision !== "string" ||
              !result.previousRevision
            )
              throw new Error("Invalid Codex read receipt");
            const ack: Revision = {
              revision: result.revision,
              previousRevision: result.previousRevision,
            };
            // A third click may still be looking at the snapshot from before
            // either of the first two writes. Do not accept it as a new read.
            if (
              revision &&
              revision !== ack.previousRevision &&
              revision !== ack.revision
            )
              ack.visibleRevision = revision;
            if (current(row)) confirm(row, ack);
            return ack;
          } catch {
            if (current(row)) failed();
            return undefined;
          }
        })();
        pending.set(id, job);
        sending.set(id, row);
        try {
          await job;
        } finally {
          if (pending.get(id) === job) {
            pending.delete(id);
            sending.delete(id);
          }
        }
      };
    };
  };
}

// Never consume a later reply, a pending gesture or another session's flag.
export function reviewUnread(
  manual: ReturnType<ReturnType<typeof createCodexMarks>>,
  session: SessionPin & Pick<Session, "codexReadState">,
  receipt?: Receipt,
  through = Infinity,
) {
  if (
    receipt?.seen === false &&
    receipt.pendingRead === undefined &&
    sessionKey(receipt) === sessionKey(session) &&
    Math.max(receipt.at, activity(receipt)) <= through
  )
    return manual(session, receipt)();
}
