import type { SessionMessage } from "@agent-hud/protocol";
import type { SessionChatServices } from "../PanelContext";

type Page = Awaited<ReturnType<SessionChatServices["read"]>>;
export function isChatTurn(
  row: SessionMessage,
): row is SessionMessage & { text: string } {
  return Boolean(
    row.text?.trim() && (row.isPrompt || row.role === "assistant"),
  );
}

// One native byte window can contain only tool traffic. Cross a bounded
// number of empty windows without losing the tail's forward cursor or
// concealing the previous-page control. Never persist/inspect tool payloads.
export async function skipEmptyHistory(
  page: Page,
  before: (cursor: number) => Promise<Page>,
  active = () => true,
  { limit = 3, stopAt = 0, reportErrors = false } = {},
) {
  let head = page;
  for (let i = 0; i < limit; i++) {
    const cursor = head.previousMessageCursor;
    if (
      !active() ||
      head.messagesPending ||
      head.messageNotice ||
      !head.messagesTruncatedBefore ||
      cursor == null ||
      cursor <= stopAt ||
      head.messages?.some(isChatTurn)
    )
      break;
    // A speculative read may fail on a rotating log. Keep the original
    // cursor so the reader can retry from this point.
    const prior = await before(cursor).catch((error) => {
      if (reportErrors) throw error;
      return undefined;
    });
    if (!prior || !active()) break;
    if (prior.messagesPending || prior.messageNotice) {
      if (reportErrors)
        return {
          ...head,
          messagesPending: prior.messagesPending,
          messageNotice: prior.messageNotice,
        };
      break;
    }
    const next = prior.previousMessageCursor;
    if (next != null && next >= cursor) break;
    head = {
      ...head,
      messages: prior.messages,
      previousMessageCursor: next,
      messagesTruncatedBefore:
        next != null && next > 0 && !!prior.messagesTruncatedBefore,
    };
  }
  return head;
}

// A native tail holds up to 200 messages. Retain at most one extra page
// while a long tool call pushes visible messages outside the byte window.
const maxTurns = 400;
const maxChars = 512 * 1024;
export async function reconcileChatTail(
  previous: Page | undefined,
  tail: Page,
  readFrom: (cursor: number) => Promise<Page>,
  active = () => true,
): Promise<{ page: Page; provisional: boolean }> {
  const current = { page: tail, provisional: false };
  if (!previous || tail.messageNotice) return current;
  const held = (previous.messages ?? []).filter(isChatTurn);
  if (!held.length) return current;
  const incoming = (tail.messages ?? []).filter(isChatTurn);
  const hold = (pending: boolean) => ({
    page: { ...previous, messagesPending: pending },
    provisional: true,
  });
  if (tail.messagesPending && !incoming.length) return hold(true);
  const start = tail.previousMessageCursor;
  if (!tail.messagesTruncatedBefore || start == null || incoming.length >= 200)
    return current;
  const from = previous.nextMessageCursor,
    end = tail.nextMessageCursor;
  if (from == null || end == null)
    return incoming.length ? current : hold(false);
  if (end < from) return current; // log was replaced or truncated
  if (!incoming.length) {
    // Scan a gap only when there is actually new text to connect. If the
    // two scanned windows overlap, the empty interval is already verified.
    const kept = hold(false);
    if (start <= from) kept.page.nextMessageCursor = end;
    return kept;
  }
  const established = new Map(held.map((row) => [row.id, row]));
  const overlap = incoming.some((row) => established.has(row.id));
  if (end === from && !overlap) return current;
  if (start > from && !overlap) {
    // Verify a disjoint byte window before joining. More distant histories
    // remain available from the native tail's previous-page cursor.
    let position = from;
    const inTail = new Set(incoming.map((row) => row.id));
    for (let i = 0; i < 2 && position < start; i++) {
      if (!active()) return hold(false);
      const bridge = await readFrom(position);
      if (!active()) return hold(false);
      if (bridge.messageNotice) return current;
      if (bridge.messagesPending) return hold(true);
      const reached =
        bridge.nextMessageCursor ?? (bridge.messagesComplete ? end : undefined);
      if (reached == null || reached <= position) return current;
      for (const row of bridge.messages ?? []) {
        if (inTail.has(row.id)) break; // the log may have grown since the tail read
        if (isChatTurn(row)) established.set(row.id, row);
      }
      position = reached;
    }
    if (position < start) return current;
  }
  for (const row of incoming) established.set(row.id, row);
  const messages = [...established.values()];
  if (
    messages.length > maxTurns ||
    messages.reduce((n, row) => n + (row.text?.length ?? 0), 0) > maxChars
  )
    return current; // the native tail retains its own valid paging boundary
  return {
    page: {
      ...tail,
      messages,
      previousMessageCursor: previous.previousMessageCursor,
      messagesTruncatedBefore: previous.messagesTruncatedBefore,
    },
    provisional: false,
  };
}
