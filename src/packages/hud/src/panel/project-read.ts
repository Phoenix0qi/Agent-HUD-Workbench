import type {
  Session,
  SessionsQuery,
  SessionsResponse,
  Snapshot,
} from "@agent-hud/protocol";
import { projectKey } from "../project-path.ts";
import { sessionKey } from "./session-pins.ts";
import { codexStates } from "./codex-read-marks.ts";
import { same, type Receipt } from "./reply-receipt.ts";
import {
  reviewUnread,
  type CodexReadWriter,
  type replyHistory,
} from "./reply-history.ts";

type View = Pick<Snapshot, "mode" | "sessions" | "codexDesktopUnreadIds">;
type Target = { session: Session; receipt: Receipt };
export const undoMs = 6000;

// Use the full index, including collapsed projects and older conversations.
// Desktop can list more markers than a single unreadSessions request allows.
async function lookup(
  candidates: Receipt[],
  query: (params: SessionsQuery) => Promise<SessionsResponse>,
) {
  const items: Session[] = [];
  let revision: number | undefined;
  for (let start = 0; start < candidates.length; start += 512) {
    const batch = candidates.slice(start, start + 512);
    const data = await query({
      scope: "all",
      state: "unread",
      unreadSessions: batch.map(({ source, id }) => ({ source, id })),
      projectPreviewLimit: batch.length,
      includeTitleHints: false,
    });
    if (
      data.items.length !== data.total ||
      data.nextOffset != null ||
      (revision !== undefined && revision !== data.revision)
    )
      throw new Error("Incomplete or changed unread index");
    items.push(...data.items);
    revision = data.revision;
  }
  return items;
}

export async function projectReceipts(
  key: string,
  receipts: readonly Receipt[],
  query: (params: SessionsQuery) => Promise<SessionsResponse>,
  view?: View,
) {
  const captured = Date.now();
  const local: Receipt[] = [];
  const desktop: Target[] = [];
  const result = { local, desktop, skipped: false };
  const candidates = new Map(
    receipts
      .filter((r) => !r.seen && r.pendingRead === undefined)
      .map((r) => [sessionKey(r), r]),
  );
  const items = await lookup([...candidates.values()], query);
  const ids =
    view?.mode === "live" && Array.isArray(view.codexDesktopUnreadIds)
      ? new Set(view.codexDesktopUnreadIds)
      : undefined;
  const visible = codexStates(view?.sessions ?? []);
  const indexed = codexStates(items);
  for (const session of items) {
    const project = session.projectless
      ? "unassigned"
      : session.project || session.cwd || "unassigned";
    if (projectKey(project) !== key) continue;
    const id = sessionKey(session);
    const receipt = candidates.get(id);
    if (!receipt) continue;
    candidates.delete(id);
    if (
      !ids ||
      session.source !== "codex" ||
      (session.codexDesktopUnread === undefined && !ids.has(session.id))
    ) {
      local.push(receipt);
      continue;
    }
    // Require agreement between the clicked view and the complete index.
    // A missing receipt, duplicate ID or later revision is not permission
    // to acknowledge whatever happens to be newest six seconds from now.
    const state = visible.get(session.id);
    const revision = indexed.get(session.id)?.revision;
    if (
      !ids.has(session.id) ||
      session.codexDesktopUnread !== true ||
      !revision?.trim() ||
      state === null ||
      (state && state.revision !== revision) ||
      Date.parse(session.lastMessageAt ?? "") > captured ||
      Date.parse(session.liveFacts?.endedAt ?? "") > captured
    ) {
      result.skipped = true;
      continue;
    }
    desktop.push({ session, receipt });
  }
  return result;
}

// Local marks remain immediately undoable. A native mark cannot safely be
// reversed, so defer the actual requests until the whole undo period ends.
export function startProjectRead(
  history: typeof replyHistory,
  targets: Awaited<ReturnType<typeof projectReceipts>>,
  view: View,
  write: CodexReadWriter | undefined,
  failed: () => void,
  finished: () => void,
) {
  const local = history.markBatch(targets.local);
  const desktop = targets.desktop;
  if (!desktop.length)
    return { ...local, deferred: false, skipped: targets.skipped };
  const states = codexStates(desktop.map((t) => t.session));
  const manual = history.manualActions(
    view,
    async (id, read, revision) => {
      if (!read || !write || !revision || states.get(id)?.revision !== revision)
        throw new Error("Project read revision changed");
      return write(id, true, revision);
    },
    failed,
  );
  let waiting = true;
  const submit = async () => {
    waiting = false;
    for (const { session, receipt } of desktop) {
      const current = history
        .read()
        .find((r) => r.source === session.source && r.id === session.id);
      if (same(current, receipt)) await reviewUnread(manual, session, receipt);
    }
    if (targets.skipped) failed();
  };
  const timer = setTimeout(
    () => void submit().catch(failed).finally(finished),
    undoMs,
  );
  return {
    count: local.count + desktop.length,
    deferred: true,
    skipped: targets.skipped,
    undo() {
      if (!waiting) return;
      waiting = false;
      clearTimeout(timer);
      local.undo();
      finished();
    },
  };
}
