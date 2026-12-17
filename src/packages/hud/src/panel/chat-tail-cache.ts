import { earlierToSearch, readWindow, resumeSearch } from "./chat-window.ts";
import type { SessionChatServices } from "../PanelContext";
import {
  isChatTurn,
  reconcileChatTail,
  skipEmptyHistory,
} from "./chat-tail-history.ts";

export const CHAT_POLL_MS = 5000;
const PREVIEW_MS = 3 * 60 * 1000;
type Page = Awaited<ReturnType<SessionChatServices["read"]>>;
type Saved = { page: Page; at: number };
type Entry = {
  saved?: Saved;
  retry?: boolean;
  pending?: Promise<Page>;
  readers?: Set<() => boolean>;
  scan?: Page;
};

// Only recent tails the user actually opened live here. Each webview and
// service has its own bounded cache. Forward history pages are never cached.
const byService = new WeakMap<SessionChatServices, Map<string, Entry>>();
const key = (source: string, id: string) => JSON.stringify([source, id]);

export function previewTail(
  service: SessionChatServices,
  source: string,
  id: string,
) {
  const saved = byService.get(service)?.get(key(source, id))?.saved;
  return saved && Date.now() - saved.at < PREVIEW_MS ? saved : undefined;
}

export function cachedTail(
  service: SessionChatServices,
  source: string,
  id: string,
) {
  const saved = previewTail(service, source, id);
  return saved &&
    !byService.get(service)?.get(key(source, id))?.retry &&
    Date.now() - saved.at < CHAT_POLL_MS
    ? saved
    : undefined;
}

// Keep separate previews for the progress and question/answer views. Their
// cursors can differ even when the underlying log has the same length.
const extended = new WeakMap<SessionChatServices, SessionChatServices>();
export function withProgress(service: SessionChatServices) {
  let entry = extended.get(service);
  if (!entry) {
    entry = {
      ...service,
      read: (id, source, cursor, before) =>
        service.read(id, source, cursor, before, true),
    };
    extended.set(service, entry);
  }
  return entry;
}

export function invalidateTail(
  service: SessionChatServices,
  source: string,
  id: string,
) {
  for (const owner of [service, extended.get(service)]) {
    if (!owner) continue;
    const entries = byService.get(owner);
    const identity = key(source, id);
    const old = entries?.get(identity);
    if (old) entries!.set(identity, { saved: old.saved, retry: true });
  }
}

export function readTail(
  service: SessionChatServices,
  source: string,
  id: string,
  shown?: Page,
  active?: () => boolean,
) {
  let entries = byService.get(service);
  if (!entries) {
    entries = new Map();
    byService.set(service, entries);
  }
  const identity = key(source, id);
  const entry = entries.get(identity) ?? {};
  const interested = active ?? (() => true);
  if (entry.pending) {
    // A view may have remounted or received a revision since the read
    // started. Continue if any current subscriber still needs this page.
    const readers = entry.readers!;
    for (const reader of readers) if (!reader()) readers.delete(reader);
    readers.add(interested);
    return entry.pending;
  }
  entries.delete(identity);
  entries.set(identity, entry);
  if (entries.size > 8) entries.delete(entries.keys().next().value!);
  const previous = previewTail(service, source, id)?.page ?? shown;
  const readers = new Set([interested]);
  entry.readers = readers;
  const current = () =>
    entries.get(identity) === entry && [...readers].some((reader) => reader());
  const read = (cursor?: number, before?: number) =>
    readWindow(service, source, id, cursor, before);
  const pending = read()
    .then(async (raw) => {
      // Resume the last verified empty span, even when a busy session is
      // appending tool output. Each batch releases the IPC and the UI.
      const from = previous?.messages?.some(isChatTurn)
        ? (previous.nextMessageCursor ?? 0)
        : 0;
      const start = resumeSearch(raw, entry.scan);
      const found = await skipEmptyHistory(
        start,
        (before) => read(undefined, before),
        current,
        { limit: 6, stopAt: from, reportErrors: true },
      );
      if (!current()) return { page: raw, provisional: true };
      if (!found.messageNotice && !found.messagesPending) {
        const advanced =
          (found.previousMessageCursor ?? 0) <
          (start.previousMessageCursor ?? 0);
        entry.scan =
          advanced && earlierToSearch(found, from) ? found : undefined;
      }
      const result = await reconcileChatTail(previous, found, read, current);
      if (entry.scan && !found.messageNotice)
        return {
          page: { ...result.page, messagesPending: true },
          provisional: true,
        };
      return result;
    })
    .then(({ page, provisional }) => {
      if (!current()) return page;
      // Keep the last confirmed preview on a transient failure, with its
      // original age. An explicitly empty/truncated log still replaces it.
      if (page.messageNotice || page.messagesPending) {
        entry.retry = true;
        return page;
      }
      const length = (page.messages ?? []).reduce(
        (chars, row) => chars + (row.text?.length ?? 0),
        0,
      );
      entry.retry = provisional || earlierToSearch(page);
      if (length > 256 * 1024) entry.saved = undefined;
      else if (!entry.retry) entry.saved = { page, at: Date.now() };
      else if (entry.saved && page.messages?.some(isChatTurn))
        entry.saved = { page, at: entry.saved.at };
      return page;
    })
    .catch((error) => {
      entry.retry = true;
      throw error;
    })
    .finally(() => {
      entry.pending = undefined;
      entry.readers = undefined;
    });
  entry.pending = pending;
  return pending;
}
