import { sessionStatus } from "@agent-hud/ui/lib/session-status";
import { useLayoutEffect, useRef } from "react";
import { ChevronDown, ChevronUp, Eye, EyeOff, X } from "lucide-react";
import { useT } from "@agent-hud/ui/format-context";
import {
  sessionKey,
  isSessionPinned,
  type SessionPin,
} from "@agent-hud/hud/session-pins";
import type { Session, Snapshot } from "@agent-hud/protocol";
import { sessionClient } from "../lib/sessions";
import { useSessions } from "../lib/use-sessions";
import { useReadRows } from "./SessionRead";
import { watchLimit, watchQuery, type WatchList } from "./workspace-watch";
import "./workspace-watch.css";

export function WatchButton({
  watch,
  session,
  compact = false,
}: {
  watch: WatchList;
  session: SessionPin & { title: string };
  compact?: boolean;
}) {
  const t = useT();
  const selected = isSessionPinned(session, watch.list);
  const full = !selected && watch.list.length >= watchLimit;
  const label = full
    ? t("Watch up to four sessions. Remove one to add another.")
    : selected
      ? t("Stop watching")
      : t("Watch session");
  return (
    <button
      type="button"
      className="workspace-watch-toggle"
      aria-pressed={selected}
      title={label}
      aria-label={label + " · " + session.title}
      disabled={full}
      onClick={() => watch.toggle(session)}
    >
      {selected && !compact ? (
        <EyeOff size={15} aria-hidden />
      ) : (
        <Eye size={15} aria-hidden />
      )}
      {!compact && (
        <span>{selected ? t("Stop watching") : t("Watch session")}</span>
      )}
    </button>
  );
}

export function useWatchedRows(
  { open, list }: WatchList,
  known: Session[],
  snapshot: Snapshot,
  active: boolean,
  action: Parameters<typeof useSessions>[3],
) {
  const query = watchQuery(list, list.length ? known : []);
  const missing = useSessions(
    query,
    snapshot.sessionsRevision ?? 0,
    active && open && query.pinnedSessions.length > 0,
    action,
    "watch",
  );
  const failed = !!missing.error && query.pinnedSessions.length > 0;
  const current = !failed && missing.page?.key === JSON.stringify(query);
  const prior = useRef(new Map<string, Session>());
  const rows = new Map<string, Session>();
  for (const item of current ? (missing.page?.items ?? []) : [])
    rows.set(sessionKey(item), item);
  // currentSessionRows puts the preferred revision first.
  for (let i = list.length ? known.length - 1 : -1; i >= 0; i--)
    rows.set(sessionKey(known[i]), known[i]);
  // Keep only these slots visible as a search or project switch moves
  // their row from the ordinary list to the separate batched read.
  for (const pin of list) {
    const key = sessionKey(pin);
    const before = prior.current.get(key);
    if (!current && !rows.has(key) && before) rows.set(key, before);
  }
  useLayoutEffect(() => {
    const saved = new Map<string, Session>();
    for (const pin of list) {
      const key = sessionKey(pin);
      const row = rows.get(key);
      if (row) saved.set(key, row);
    }
    prior.current = saved;
  });
  return { rows, missing, failed, current, query };
}

export function WorkspaceWatch({
  watch,
  watched,
  snapshot,
  selected,
  onSelect,
}: {
  watch: WatchList;
  watched: ReturnType<typeof useWatchedRows>;
  snapshot: Snapshot;
  selected?: SessionPin | null;
  onSelect: (session: Session) => void;
}) {
  const t = useT();
  const { open, setOpen, list, toggle } = watch;
  const { rows, missing, failed, current, query } = watched;
  const readRow = useReadRows();
  return (
    <aside className="workspace-watch" aria-label={t("Watching")}>
      <header>
        <button
          type="button"
          className="workspace-watch-heading"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Eye size={15} aria-hidden />
          <strong>{t("Watching")}</strong>
          <span>
            {list.length} / {watchLimit}
          </span>
          {open ? (
            <ChevronUp size={14} aria-hidden />
          ) : (
            <ChevronDown size={14} aria-hidden />
          )}
        </button>
        {open && failed && (
          <button
            type="button"
            className="workspace-watch-retry"
            onClick={missing.retry}
            title={missing.error ?? undefined}
          >
            {t("Retry")}
          </button>
        )}
      </header>
      {open && (
        <div className="workspace-watch-grid">
          {list.map((pin) => {
            const key = sessionKey(pin);
            const stale = failed && isSessionPinned(pin, query.pinnedSessions);
            const row = rows.get(key);
            const title =
              row?.title ||
              (row
                ? t("(untitled session)")
                : current || failed
                  ? t("Unavailable")
                  : t("Reading local activity…"));
            const project = row?.projectless
              ? t("Unassigned")
              : row?.desktopProject?.projectLabel ||
                row?.projectLabel ||
                (row?.project && missing.page?.projectLabels?.[row.project]) ||
                (row?.project || row?.cwd)
                  ?.split(/[\\/]/)
                  .filter(Boolean)
                  .pop();
            const client = sessionClient(row ?? pin, snapshot.providers);
            const identity = [client, project].filter(Boolean).join(" · ");
            const observed = row?.liveFacts?.lastEventAt || row?.updatedAt;
            const time = observed ? new Date(observed) : null;
            const status = stale ? "unverified" : (row?.state ?? "unverified");
            // A title hint only disambiguates equal titles, never a reply.
            const summary =
              !stale && row?.liveFacts?.message?.trim().slice(0, 200);
            const currentRow = selected && sessionKey(selected) === key;
            const read = readRow(pin, () => row && onSelect(row));
            return (
              <div
                className="workspace-watch-card"
                data-state={status}
                key={key}
              >
                <button
                  type="button"
                  className="workspace-watch-open"
                  aria-current={currentRow || undefined}
                  aria-label={[
                    t("Open conversation"),
                    identity,
                    title,
                    read.badge && t("Unread"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  disabled={!row}
                  {...read.props}
                >
                  <small className="workspace-watch-source" title={identity}>
                    {identity}
                  </small>
                  <strong title={title}>{title}</strong>
                  {summary && (
                    <span className="workspace-watch-summary" title={summary}>
                      {summary}
                    </span>
                  )}
                  <span className="workspace-watch-state">
                    {read.badge}
                    <span
                      data-session-state={status}
                      data-outcome={
                        status === "idle" ? row?.liveFacts?.outcome : undefined
                      }
                    >
                      {row && !stale ? sessionStatus(row, t) : t("Unverified")}
                    </span>
                    {time && Number.isFinite(time.getTime()) && (
                      <time dateTime={observed} title={time.toLocaleString()}>
                        {time.toLocaleString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </time>
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  className="workspace-unwatch"
                  title={t("Stop watching")}
                  aria-label={t("Stop watching") + " · " + title}
                  onClick={() => toggle(pin)}
                >
                  <X size={14} aria-hidden />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}
