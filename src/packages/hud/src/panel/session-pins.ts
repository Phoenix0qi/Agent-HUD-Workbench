import type { Session } from "@agent-hud/protocol";
import { createPinStore } from "./pin-store.ts";

export type SessionPin = Pick<Session, "source" | "id">;
function valid(session: SessionPin) {
  return (
    typeof session?.source === "string" &&
    session.source.trim().length > 0 &&
    typeof session.id === "string" &&
    session.id.trim().length > 0
  );
}

function pinStore(prefix: string) {
  return createPinStore<SessionPin>(
    prefix,
    ({ source, id }) => JSON.stringify([source, id]),
    (raw) => {
      const pair = JSON.parse(raw);
      if (!Array.isArray(pair) || pair.length !== 2) return;
      const session = { source: pair[0], id: pair[1] };
      return valid(session) ? session : undefined;
    },
  );
}
// A local pin follows the conversation into its current project. It never
// changes that project's rank, or needs to retain a local folder path.
const sessions = pinStore("agenthud.workbench.session-pin.");
const local = pinStore("agenthud.workbench.project-session-pin.");
export const getLocalPins = local.getPins;
export const useLocalPins = local.usePins;
export function toggleLocalPin(session: SessionPin) {
  if (valid(session)) local.toggle({ source: session.source, id: session.id });
}
export const sessionKey = ({ source, id }: SessionPin) =>
  JSON.stringify([source, id]);
export function distinctPins(...sets: (readonly SessionPin[])[]) {
  const byKey = new Map<string, SessionPin>();
  for (const list of sets)
    for (const pin of list) {
      if (valid(pin))
        byKey.set(sessionKey(pin), { source: pin.source, id: pin.id });
    }
  return [...byKey.values()];
}
export function localFirst<T extends SessionPin>(
  rows: readonly T[],
  rank: ReadonlyMap<string, number>,
) {
  const pinned: T[] = [],
    others: T[] = [];
  for (const row of rows)
    (rank.has(sessionKey(row)) ? pinned : others).push(row);
  pinned.sort((a, b) => rank.get(sessionKey(a))! - rank.get(sessionKey(b))!);
  return { pinned, others };
}
export const getSessionPins = sessions.getPins;
export const useSessionPins = sessions.usePins;
export function isSessionPinned(
  session: SessionPin,
  list: readonly SessionPin[],
) {
  return (
    valid(session) &&
    list.some((p) => p.source === session.source && p.id === session.id)
  );
}

export function toggleSessionPin(session: SessionPin) {
  if (!valid(session)) return;
  const { source, id } = session;
  sessions.toggle({ source, id });
}
