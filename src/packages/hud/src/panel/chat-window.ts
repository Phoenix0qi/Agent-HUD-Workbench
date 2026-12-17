import { withReadDeadline } from "@agent-hud/ui/lib/read-deadline";
import type { SessionChatServices } from "../PanelContext";
import { isChatTurn } from "./chat-tail-history.ts";

export type MessagePage = Awaited<ReturnType<SessionChatServices["read"]>>;
export class ChatReadMismatch extends Error {}

export async function readWindow(
  service: SessionChatServices,
  source: string,
  id: string,
  cursor?: number,
  before?: number,
): Promise<MessagePage> {
  const page = await withReadDeadline(service.read(id, source, cursor, before));
  if (
    page.session?.source &&
    (page.session.source !== source || page.session.id !== id)
  )
    throw new ChatReadMismatch();
  return page;
}

export function earlierToSearch(page: MessagePage, stopAt = 0) {
  return (
    !!page.messagesTruncatedBefore &&
    (page.previousMessageCursor ?? 0) > stopAt &&
    !page.messageNotice &&
    !page.messagesPending &&
    !page.messages?.some(isChatTurn)
  );
}

// A new append can share the verified empty span only if both windows
// overlap and the end hasn't moved backwards (truncation or replacement).
export function resumeSearch(raw: MessagePage, scanned?: MessagePage) {
  const end = scanned?.nextMessageCursor;
  const start = raw.previousMessageCursor;
  if (
    !scanned ||
    !earlierToSearch(raw) ||
    end == null ||
    start == null ||
    start > end ||
    end > (raw.nextMessageCursor ?? -1)
  )
    return raw;
  return {
    ...raw,
    previousMessageCursor: Math.min(
      start,
      scanned.previousMessageCursor ?? start,
    ),
  };
}

// "Read from beginning" should also cross pages of tool output. Keep this
// work bounded; the caller still has a forward cursor for longer spans.
export async function readForward(
  service: SessionChatServices,
  source: string,
  id: string,
  start: number,
  active: () => boolean,
) {
  let cursor = start;
  let page = await readWindow(service, source, id, cursor);
  for (let i = 0; i < 12 && active(); i++) {
    const next = page.nextMessageCursor;
    if (
      page.messageNotice ||
      page.messagesPending ||
      page.messagesComplete ||
      page.messages?.some(isChatTurn) ||
      next == null ||
      next <= cursor
    )
      break;
    cursor = next;
    page = await readWindow(service, source, id, cursor);
  }
  return page;
}
