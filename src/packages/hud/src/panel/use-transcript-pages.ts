import { useEffect, useRef, useState, type RefObject } from "react";
import { isChatTurn, skipEmptyHistory } from "./chat-tail-history";
import type { SessionChatServices } from "../PanelContext";
import { useT } from "@agent-hud/ui/format-context";
import { ChatReadTimeout } from "@agent-hud/ui/lib/read-deadline";
import { ChatReadMismatch, readForward, readWindow } from "./chat-window";
import {
  cachedTail,
  CHAT_POLL_MS,
  previewTail,
  invalidateTail,
  readTail,
} from "./chat-tail-cache";

type Page = Awaited<ReturnType<SessionChatServices["read"]>>;

export function useTranscriptPages(
  service: SessionChatServices,
  source: string,
  id: string,
  revision: number,
  active: boolean,
  follow: RefObject<boolean>,
  sentAt?: number,
  updatedAt?: string | null,
) {
  const t = useT();
  const [retryIndex, setRetryIndex] = useState(0);
  const reason = (cause: unknown) => {
    if (cause instanceof ChatReadTimeout)
      return t("Reading messages timed out.");
    if (
      cause instanceof ChatReadMismatch ||
      cause === "Session was not found; refresh first"
    )
      return t("The session is not available yet.");
    return String(cause || t("Could not read this conversation."));
  };
  const [page, setPage] = useState<Page | undefined>(
    () => previewTail(service, source, id)?.page,
  );
  const shown = useRef(page);
  const firstRead = useRef(true);
  const wake = useRef<() => void>(() => {});
  const lastUpdate = useRef(updatedAt);
  const [refreshingPreview, setRefreshingPreview] = useState(
    () =>
      !!previewTail(service, source, id) && !cachedTail(service, source, id),
  );
  const [cursor, setCursor] = useState<number>();
  const [error, setError] = useState("");
  const [olderError, setOlderError] = useState("");
  const [loadingOlder, setLoadingOlder] = useState(false);
  const olderRequest = useRef<symbol | null>(null);
  const retryOlder = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const manuallyLoaded = useRef(0);
  const deferred = useRef<Page | undefined>(undefined);
  function show(next: Page | undefined) {
    shown.current = next;
    setPage(next);
  }
  function showLatest(next: Page) {
    const before = shown.current;
    const hasTurns = next.messages?.some(isChatTurn);
    // A tail's rolling window can drop rows before the current reading
    // position. Accept that snapshot once the reader reaches the bottom.
    if (!follow.current && hasTurns && before?.messages?.length) {
      deferred.current = next;
      return;
    }
    deferred.current = undefined;
    if (
      manuallyLoaded.current &&
      before?.messages?.length &&
      next.messages?.length
    ) {
      const overlap = before.messages.findIndex(
        (row) => row.id === next.messages![0].id,
      );
      if (
        overlap >= 0 &&
        overlap + next.messages.length <= manuallyLoaded.current + 200
      ) {
        show({
          ...next,
          previousMessageCursor: before.previousMessageCursor,
          messagesTruncatedBefore: before.messagesTruncatedBefore,
          messages: [...before.messages.slice(0, overlap), ...next.messages],
        });
        return;
      }
    }
    manuallyLoaded.current = 0;
    show(next);
  }
  function resume() {
    if (deferred.current) showLatest(deferred.current);
  }
  useEffect(() => {
    if (updatedAt && lastUpdate.current && updatedAt !== lastUpdate.current)
      wake.current();
    if (updatedAt) lastUpdate.current = updatedAt;
  }, [updatedAt]);
  useEffect(() => {
    if (!active) return;
    const opening = firstRead.current;
    firstRead.current = false;
    let cancelled = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    const live = () => !cancelled;
    let reading = false,
      stalled = 0,
      boundary = "",
      lastRead = 0;
    // A focus change or a new timestamp from the recipient list can arrive
    // before the old five-second poll. Never restart a live archive scan.
    const awaken = () => {
      if (
        cursor !== undefined ||
        reading ||
        cancelled ||
        document.hidden ||
        failures ||
        stalled ||
        Date.now() - lastRead < 600
      )
        return;
      clearTimeout(timer);
      void refresh();
    };
    wake.current = awaken;
    window.addEventListener("focus", awaken);
    document.addEventListener("visibilitychange", awaken);
    function failed(message: string) {
      setRefreshingPreview(false);
      setError(message);
      timer = setTimeout(refresh, Math.min(10000, 1200 * 2 ** failures++));
    }
    async function refresh() {
      reading = true;
      lastRead = Date.now();
      try {
        const next =
          cursor === undefined
            ? await readTail(service, source, id, shown.current, live)
            : await readForward(service, source, id, cursor, live);
        if (cancelled) return;
        if (next.messageNotice && !next.messages?.some(isChatTurn)) {
          if (!shown.current?.messages?.some(isChatTurn)) show(next);
          failed(next.messageNotice);
          return;
        }
        if (next.messagesPending) {
          const marker = JSON.stringify([
            next.previousMessageCursor,
            next.nextMessageCursor,
          ]);
          stalled = boundary === marker ? stalled + 1 : 1;
          boundary = marker;
          if (stalled >= 12) {
            failed(t("Reading messages timed out."));
            return;
          }
        } else {
          stalled = 0;
          boundary = "";
        }
        failures = 0;
        setRefreshingPreview(false);
        setError("");
        if (cursor === undefined) showLatest(next);
        else show(next);
        if (next.messagesPending || cursor === undefined)
          timer = setTimeout(
            refresh,
            next.messagesPending
              ? Math.min(1400, 320 * Math.max(1, stalled - 3))
              : sentAt && Date.now() - sentAt < 12000
                ? 850
                : CHAT_POLL_MS,
          );
      } catch (cause) {
        if (cancelled) return;
        failed(reason(cause));
      } finally {
        reading = false;
      }
    }
    const recent =
      cursor === undefined ? cachedTail(service, source, id) : undefined;
    if (recent) {
      lastRead = recent.at;
      setRefreshingPreview(false);
      showLatest(recent.page);
      setError("");
      timer = setTimeout(
        refresh,
        Math.max(0, CHAT_POLL_MS - (Date.now() - recent.at)),
      );
    } else {
      const stale =
        cursor === undefined ? previewTail(service, source, id) : undefined;
      const showingPreview = !!stale && (opening || !shown.current);
      if (stale && !shown.current) show(stale.page);
      setRefreshingPreview(showingPreview);
      void refresh();
    }
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener("focus", awaken);
      document.removeEventListener("visibilitychange", awaken);
    };
  }, [service, source, id, revision, cursor, active, retryIndex, sentAt]);
  function retry() {
    if (cursor === undefined) invalidateTail(service, source, id);
    setError("");
    setRetryIndex((n) => n + 1);
  }
  function cancelOlder() {
    olderRequest.current = null;
    clearTimeout(retryOlder.current);
  }
  useEffect(() => {
    if (!active) setLoadingOlder(false);
    return cancelOlder;
  }, [service, source, id, active]);
  function previous() {
    const before = shown.current?.previousMessageCursor ?? undefined;
    if (
      !active ||
      cursor !== undefined ||
      before == null ||
      olderRequest.current
    )
      return;
    const request = Symbol();
    olderRequest.current = request;
    setLoadingOlder(true);
    setOlderError("");
    let pendingReads = 0;
    async function read() {
      try {
        const prior = await skipEmptyHistory(
          await readWindow(service, source, id, undefined, before),
          (boundary) => readWindow(service, source, id, undefined, boundary),
          () => olderRequest.current === request,
          { limit: 12, reportErrors: true },
        );
        if (olderRequest.current !== request) return;
        if (prior.messagesPending) {
          if (++pendingReads >= 16) throw new ChatReadTimeout();
          retryOlder.current = setTimeout(read, 650);
          return;
        }
        const current = shown.current;
        if (current && current.previousMessageCursor === before) {
          if (prior.messageNotice && !prior.messages?.length)
            setOlderError(prior.messageNotice);
          else {
            const seen = new Set(current.messages?.map((row) => row.id));
            const rows = (prior.messages ?? []).filter(
              (row) => !seen.has(row.id),
            );
            manuallyLoaded.current =
              rows.length + (current.messages?.length ?? 0);
            const candidate = prior.previousMessageCursor;
            const more =
              candidate != null &&
              candidate > 0 &&
              before != null &&
              candidate < before
                ? candidate
                : null;
            show({
              ...current,
              previousMessageCursor: more,
              messagesTruncatedBefore: more != null,
              messages: [...rows, ...(current.messages ?? [])],
            });
          }
        }
      } catch (cause) {
        if (olderRequest.current !== request) return;
        setOlderError(reason(cause));
      }
      if (olderRequest.current === request) {
        olderRequest.current = null;
        setLoadingOlder(false);
      }
    }
    void read();
  }
  function goToPage(next?: number) {
    cancelOlder();
    deferred.current = undefined;
    manuallyLoaded.current = 0;
    follow.current = next === undefined;
    setLoadingOlder(false);
    setOlderError("");
    setError("");
    show(
      next === undefined ? previewTail(service, source, id)?.page : undefined,
    );
    setCursor(next);
  }
  return {
    page,
    cursor,
    goToPage,
    previous,
    resume,
    refreshingPreview,
    loadingOlder,
    error,
    olderError,
    retry,
  };
}
