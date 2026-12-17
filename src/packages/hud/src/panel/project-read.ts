import type {
  Session,
  SessionsQuery,
  SessionsResponse,
} from "@agent-hud/protocol";
import { projectKey } from "../project-path.ts";
import { sessionKey } from "./session-pins.ts";
import type { Receipt } from "./reply-history.ts";

// Use the full index once, not the visible preview. Preserving the captured
// source+ID set prevents a reply arriving after the click from being cleared.
export async function projectReceipts(
  key: string,
  receipts: readonly Receipt[],
  query: (params: SessionsQuery) => Promise<SessionsResponse>,
) {
  const candidates = receipts.filter((r) => !r.seen);
  if (!candidates.length) return [];
  const data = await query({
    scope: "all",
    state: "unread",
    unreadSessions: candidates.map(({ source, id }) => ({ source, id })),
    projectPreviewLimit: candidates.length,
    includeTitleHints: false,
  });
  if (data.items.length < data.total || data.nextOffset != null)
    throw new Error("Incomplete unread index");
  const belongs = (s: Session) => {
    const project = s.projectless
      ? "unassigned"
      : s.project || s.cwd || "unassigned";
    return projectKey(project) === key;
  };
  const ids = new Set(data.items.filter(belongs).map(sessionKey));
  return candidates.filter((r) => ids.has(sessionKey(r)));
}
