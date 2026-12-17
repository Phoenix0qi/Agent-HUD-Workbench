import type {
  Session,
  SessionsQuery,
  SessionsResponse,
} from "@agent-hud/protocol";

export type SessionPage = SessionsResponse & { key: string; depth?: number };

/** The index can advance between publication of a snapshot and a page
 * request. A project move alone does not advance the message timestamp.
 * Return the preferred rows first; never put them into the filtered list. */
export function currentSessionRows(
  snapshot: { sessions: Session[]; sessionsRevision?: number },
  page?: Pick<SessionsResponse, "revision" | "items"> | null,
) {
  if (!page) return snapshot.sessions;
  return page.revision > (snapshot.sessionsRevision ?? 0)
    ? [...page.items, ...snapshot.sessions]
    : [...snapshot.sessions, ...page.items];
}
const identity = ({ source, id }: Pick<Session, "source" | "id">) =>
  JSON.stringify([source, id]);

// A cross-window read marker update refreshes counts, not pagination depth.
export function sameListFilter(prior: string, key: string) {
  if (prior === key) return true;
  const withoutMarkers = (raw: string) =>
    JSON.stringify({ ...JSON.parse(raw), unreadSessions: undefined });
  return withoutMarkers(prior) === withoutMarkers(key);
}

// A pin changes the order of a workspace, not its filter or loaded depth.
// Offsets count unpinned rows. Don't count a returned pin as another page.
export function workspaceDepth(page: SessionPage | null, query: SessionsQuery) {
  if (!page) return 100;
  const {
    pinnedSessions,
    unreadSessions: _oldMarkers,
    ...prior
  } = JSON.parse(page.key) as SessionsQuery;
  const { pinnedSessions: _pins, unreadSessions: _markers, ...next } = query;
  if (JSON.stringify(prior) !== JSON.stringify(next)) return 100;
  if (page.depth) return page.depth;
  const pinned = new Set((pinnedSessions ?? []).map(identity));
  const ordinary =
    page.nextOffset ??
    page.items.filter((row) => !pinned.has(identity(row))).length;
  return Math.max(100, Math.ceil(ordinary / 100) * 100);
}

export async function readWorkspacePages(
  query: SessionsQuery,
  depth: number,
  read: (params: SessionsQuery) => Promise<SessionsResponse>,
  current: () => boolean,
) {
  // Core caps a flat page at 200. Publish only the complete refreshed range
  // to avoid flashing or shrinking a deep list after a local pin changes.
  let page = await read({ ...query, offset: 0, limit: Math.min(200, depth) });
  const items = page.items.slice();
  while (page.nextOffset != null && page.nextOffset < depth) {
    if (!current()) return;
    const offset = page.nextOffset;
    const more = await read({
      ...query,
      offset,
      limit: Math.min(200, depth - offset),
    });
    if (
      more.revision !== page.revision ||
      (more.nextOffset != null && more.nextOffset <= offset)
    )
      throw new Error("Session history is catching up. Try again.");
    for (const row of more.items) items.push(row);
    page = more;
  }
  return { ...page, items, depth };
}
