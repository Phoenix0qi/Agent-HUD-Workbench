import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Session,
  SessionDetail,
  SessionsQuery,
  SessionsResponse,
} from "@agent-hud/protocol";
import {
  workspaceDepth,
  sameListFilter,
  readWorkspacePages,
  type SessionPage,
} from "./session-pages";
import { withMessagePage } from "./sessions";
import { useT } from "@agent-hud/ui/format-context";
import {
  readSessionDetail,
  type SessionAction as Action,
} from "./read-session-detail";

type Page = SessionPage;

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Historical rows are local queries, owned only by the mounted Sessions page. */
export function useSessions(
  query: Omit<SessionsQuery, "offset" | "limit">,
  revision: number,
  active: boolean,
  action: Action,
  mode: "list" | "workspace" | "watch" = "list",
) {
  const actionRef = useRef(action);
  actionRef.current = action;
  const sequence = useRef(0);
  const morePending = useRef(false);
  const [page, setPage] = useState<Page | null>(null);
  const current = useRef(page);
  current.current = page;
  const prevSearchRef = useRef(query.search);
  const [fetching, setFetching] = useState(active);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const key = JSON.stringify(query);
  const retry = useCallback(() => setRefresh((value) => value + 1), []);
  useEffect(() => {
    const id = ++sequence.current;
    morePending.current = false;
    setLoadingMore(false);
    const searchChanged = prevSearchRef.current !== query.search;
    prevSearchRef.current = query.search;
    if (!active) {
      setFetching(false);
      return;
    }
    setFetching(true);
    setError(null);
    const run = () => {
      const prior =
        current.current && sameListFilter(current.current.key, key)
          ? current.current
          : null;
      // The offset counts ordinary rows. Including the extra pins here would
      // silently fetch more rows on every automatic revision.
      const limit = Math.max(
        100,
        prior?.nextOffset ?? prior?.items.length ?? 0,
      );
      const params: SessionsQuery = JSON.parse(key);
      const read = (request: SessionsQuery) =>
        actionRef.current("sessions", {
          ...request,
        }) as Promise<SessionsResponse>;
      const request =
        mode === "workspace"
          ? readWorkspacePages(
              params,
              workspaceDepth(current.current, params),
              read,
              () => sequence.current === id,
            )
          : read({ ...params, offset: 0, limit: mode === "watch" ? 1 : limit });
      void request
        .then((result) => {
          if (!result || sequence.current !== id) return;
          if (result.revision < revision)
            throw new Error("Session history is catching up. Try again.");
          setPage({ ...result, key });
          setError(null);
        })
        .catch((failure: unknown) => {
          if (sequence.current === id) setError(message(failure));
        })
        .finally(() => {
          if (sequence.current === id) setFetching(false);
        });
    };
    if (searchChanged) {
      const timer = window.setTimeout(run, 80);
      return () => {
        window.clearTimeout(timer);
        sequence.current += 1;
      };
    }
    run();
    return () => {
      sequence.current += 1;
    };
  }, [key, query.search, revision, active, refresh, mode]);

  const loading = !page && fetching;
  const updating = Boolean(page && fetching);

  const loadMore = useCallback(async () => {
    const before = current.current;
    if (
      !active ||
      fetching ||
      morePending.current ||
      !before ||
      before.key !== key ||
      before.revision < revision ||
      before.nextOffset === null
    )
      return;
    const id = sequence.current;
    morePending.current = true;
    setLoadingMore(true);
    setError(null);
    try {
      const result = (await actionRef.current("sessions", {
        ...JSON.parse(key),
        offset: before.nextOffset,
        limit: 100,
      })) as SessionsResponse;
      if (sequence.current !== id) return;
      if (result.revision !== before.revision) {
        // A page from another version can never be appended to this list.
        retry();
        return;
      }
      setPage((previous) =>
        previous?.key === key && previous.revision === result.revision
          ? {
              ...result,
              key,
              depth: (before.nextOffset ?? 0) + 100,
              items: [...previous.items, ...result.items],
            }
          : previous,
      );
    } catch (failure) {
      if (sequence.current === id) setError(message(failure));
    } finally {
      if (sequence.current === id) {
        morePending.current = false;
        setLoadingMore(false);
      }
    }
  }, [active, key, revision, fetching, retry]);
  return { page, loading, updating, loadingMore, error, loadMore, retry };
}

/** A collector clock or an unrelated session must not re-decode a cold detail. */
export function sessionFactsKey(session: Session | null | undefined) {
  if (!session) return null;
  return JSON.stringify([
    session.id,
    session.logPath,
    session.updatedAt,
    session.tokens,
    session.cost,
    session.pricedCost,
    session.unpricedTokens,
    session.contextPercent,
    session.parentId,
  ]);
}

export function useSessionDetail(
  id: string | null,
  observed: Session | null | undefined,
  active: boolean,
  action: Action,
  /** A picked turn's id: Core then adds that turn's calls. */
  turn: string | null = null,
  source: string | undefined = observed?.source,
) {
  const actionRef = useRef(action);
  actionRef.current = action;
  const sequence = useRef(0);
  const t = useT();
  const previousId = useRef<string | null>(null);
  const successful = useRef<{
    id: string;
    facts: string | null;
    refresh: number;
    turn: string | null;
  } | null>(null);
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const current = useRef(detail);
  current.current = detail;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const facts = sessionFactsKey(observed);
  const identity = JSON.stringify([source, id]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const moreMessages = useRef(false);
  const retry = useCallback(() => setRefresh((value) => value + 1), []);
  useEffect(() => {
    const version = ++sequence.current;
    moreMessages.current = false;
    setLoadingMessages(false);
    if (previousId.current !== identity) {
      previousId.current = identity;
      current.current = null;
      setDetail(null);
      setError(null);
    }
    if (!id || !active) {
      setLoading(false);
      return;
    }
    const saved = successful.current;
    if (
      current.current?.session.id === id &&
      saved?.id === identity &&
      saved.facts === facts &&
      saved.refresh === refresh &&
      saved.turn === turn
    ) {
      setLoading(false);
      return;
    }
    if (!current.current) setLoading(true);
    setError(null);
    void readSessionDetail(
      actionRef.current,
      { id, source, ...(turn ? { turn } : {}) },
      t,
    )
      .then((next) => {
        if (sequence.current !== version) return;
        successful.current = { id: identity, facts, refresh, turn };
        setDetail((old) =>
          old?.session.id === next.session.id &&
          old.session.source === next.session.source &&
          next.messageNotice &&
          !next.messages?.length &&
          old.messages?.length
            ? {
                ...next,
                messages: old.messages,
                nextMessageCursor: old.nextMessageCursor,
              }
            : next,
        );
      })
      .catch((failure: unknown) => {
        if (sequence.current === version) setError(message(failure));
      })
      .finally(() => {
        if (sequence.current === version) setLoading(false);
      });
    return () => {
      sequence.current += 1;
    };
  }, [id, identity, source, facts, active, refresh, turn]);
  const loadMessages = useCallback(async () => {
    const before = current.current;
    if (
      !active ||
      !id ||
      !before ||
      before.session.id !== id ||
      (source !== undefined && before.session.source !== source) ||
      moreMessages.current
    )
      return;
    if (before.nextMessageCursor == null) {
      if (before.messageNotice || before.messagesPending) retry();
      return;
    }
    const version = sequence.current;
    setError(null);
    moreMessages.current = true;
    setLoadingMessages(true);
    try {
      const next = await readSessionDetail(
        actionRef.current,
        {
          id,
          source: source ?? before.session.source,
          messageCursor: before.nextMessageCursor,
          messageLimit: 100,
        },
        t,
      );
      if (sequence.current !== version) return;
      setDetail((previous) =>
        previous?.session.id === id &&
        previous.nextMessageCursor === before.nextMessageCursor
          ? withMessagePage(previous, next)
          : previous,
      );
    } catch (failure) {
      if (sequence.current === version) setError(message(failure));
    } finally {
      if (sequence.current === version) {
        moreMessages.current = false;
        setLoadingMessages(false);
      }
    }
  }, [active, id, source, retry, t]);
  return {
    detail:
      detail?.session.id === id && (!source || detail.session.source === source)
        ? detail
        : null,
    loading,
    error,
    setError,
    loadMessages,
    loadingMessages,
    retry,
  };
}
