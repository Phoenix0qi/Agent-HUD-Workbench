import { DispatchToggle, SessionListActions } from "./DispatchList";
import type { Dispatch } from "./dispatch";
import { PanelLock } from "./WorkbenchTools";
import { ProjectFocus } from "./ProjectAgents";
import { setSize } from "./workbench-layout";
import { useEffect, useRef, type KeyboardEvent } from "react";
import {
  Maximize2,
  MessagesSquare,
  Minimize2,
  History,
  Search,
  SquarePen,
  X,
} from "lucide-react";
import type { Session, SessionsResponse } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { openNewInlineSession } from "./inline-session-state";
import {
  toggleSessionListExpanded,
  useSessionListExpanded,
} from "./session-list-layout";
import {
  editSessionSearch,
  setSessionFind,
  useSessionFind,
} from "./session-find";
import "./session-toolbar.css";

export function SessionToolbar({
  chat,
  managed,
  counts,
  error,
  title,
  days,
  showDetails,
  canOpen,
  board,
  onRead,
  onFoldAll,
}: {
  chat: boolean;
  error: boolean;
  managed: boolean;
  counts?: SessionsResponse["stateCounts"];
  title: string;
  days: number;
  showDetails: () => void;
  canOpen: boolean;
  board?: (Dispatch & { loading: boolean }) | null;
  onRead: (session: Session) => void;
  onFoldAll?: (collapsed: boolean) => void;
}) {
  const t = useT();
  const find = useSessionFind(managed);
  const expanded = useSessionListExpanded();
  const input = useRef<HTMLInputElement>(null);
  const sizeLabel = expanded ? t("Collapse session list") : t("Enlarge list");
  const recent =
    days === 1 ? t("Last 24 hours") : t("in the last {{days}} days", { days });
  const period = (find.search.trim() ? find.allTime : find.browseAll)
    ? t("All sessions")
    : recent;
  const filters = {
    all: t("All"),
    waiting: t("Awaiting input"),
    running: t("Running"),
    unread: t("Unread"),
  };
  const close = () =>
    setSessionFind({ search: "", open: false, allTime: true });
  const composing = useRef(false);
  const pending = useRef<"Enter" | "ArrowDown" | null>(null);
  function choose(key: string) {
    const first = input.current
      ?.closest(".hud-source-sessions")
      ?.querySelector<HTMLButtonElement>(".hud-session-item");
    if (key === "Enter") first?.click();
    else first?.focus();
  }
  // A quickly pressed Enter belongs to the new query, never the old row.
  useEffect(() => {
    if (
      !pending.current ||
      find.draft !== find.search ||
      ((!counts || board?.loading) && !error)
    )
      return;
    const key = pending.current;
    pending.current = null;
    if (!error && input.current === document.activeElement) choose(key);
  }, [counts, error, find.draft, find.search, board?.loading]);
  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (
      composing.current ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229
    )
      return;
    if (event.key === "Escape") {
      pending.current = null;
      event.stopPropagation();
      event.preventDefault();
      if (find.draft) setSessionFind({ search: "" });
      else close();
    }
    if (event.key === "ArrowDown" || event.key === "Enter") {
      event.preventDefault();
      if (
        find.draft !== find.search ||
        ((!counts || board?.loading) && !error)
      ) {
        pending.current = event.key;
        if (find.search !== find.draft) setSessionFind({ search: find.draft });
      } else if (!error) choose(event.key);
    }
  }
  return (
    <>
      <div className="hud-session-head">
        <button
          type="button"
          className="hud-session-heading"
          aria-label={title}
          title={t("Show sessions")}
          onClick={showDetails}
          disabled={!canOpen}
        >
          <MessagesSquare size={15} aria-hidden />
          <span>{title}</span>
        </button>
        {managed && (
          <div
            className="hud-state-tabs"
            role="group"
            aria-label={t("Session list")}
          >
            {(["all", "waiting", "running", "unread"] as const).map((key) => (
              <button
                key={key}
                type="button"
                data-filter={key}
                aria-pressed={find.filter === key}
                onClick={() => setSessionFind({ filter: key })}
                title={filters[key] + " · " + period}
              >
                {filters[key]}
                {counts && (
                  <span data-active={(counts[key] ?? 0) > 0}>
                    {counts[key] ?? 0}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        {chat && <DispatchToggle active={!!board} />}
        {managed && !find.open ? (
          <button
            type="button"
            className="hud-session-window hud-browse-range"
            aria-label={t("All sessions")}
            aria-pressed={find.browseAll}
            title={find.browseAll ? recent : t("All sessions")}
            onClick={() => setSessionFind({ browseAll: !find.browseAll })}
          >
            <History size={13} aria-hidden />
            <span>{period}</span>
          </button>
        ) : (
          <span className="hud-session-window">{!find.open && period}</span>
        )}
        {managed && (
          <div className="hud-list-tools">
            {chat && <PanelLock />}
            <button
              type="button"
              className="hud-session-list-action hud-find-toggle"
              aria-label={t("Search sessions")}
              title={t("Search sessions")}
              aria-expanded={find.open}
              onClick={() => {
                if (find.open) return close();
                setSessionFind({ open: true });
                requestAnimationFrame(() =>
                  input.current?.focus({ preventScroll: true }),
                );
              }}
            >
              <Search size={15} />
            </button>
            <SessionListActions
              board={board}
              onRead={onRead}
              busy={!!board?.loading || error || find.search !== find.draft}
              onFoldAll={onFoldAll}
            />
            <button
              type="button"
              className="hud-session-list-action hud-session-expand"
              aria-expanded={expanded}
              title={sizeLabel}
              aria-label={sizeLabel}
              onClick={() => {
                setSize("sessions");
                toggleSessionListExpanded();
              }}
            >
              {expanded ? (
                <Minimize2 size={14} aria-hidden />
              ) : (
                <Maximize2 size={14} aria-hidden />
              )}
            </button>
            {chat && (
              <button
                type="button"
                className="hud-session-list-action hud-session-create"
                title={t("New session")}
                aria-label={t("New session")}
                onClick={openNewInlineSession}
              >
                <SquarePen size={15} />
              </button>
            )}
          </div>
        )}
      </div>
      {managed && <ProjectFocus />}
      {find.open && (
        <div className="hud-session-search">
          <Search size={14} aria-hidden />
          <input
            ref={input}
            type="search"
            value={find.draft}
            onBlur={() => {
              pending.current = null;
              composing.current = false;
            }}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={(event) => {
              composing.current = false;
              editSessionSearch(event.currentTarget.value, false);
            }}
            spellCheck={false}
            maxLength={200}
            placeholder={t("Search sessions or paths")}
            aria-label={t("Search sessions or paths")}
            onKeyDown={navigate}
            onChange={(event) => {
              pending.current = null;
              editSessionSearch(event.currentTarget.value, composing.current);
            }}
          />
          <button
            type="button"
            className="hud-history-range"
            aria-pressed={find.allTime}
            aria-label={t("All sessions")}
            title={find.allTime ? recent : t("All sessions")}
            onClick={() => {
              setSessionFind({ allTime: !find.allTime });
              input.current?.focus();
            }}
          >
            {find.allTime ? t("All sessions") : recent}
          </button>
          <button
            type="button"
            className="hud-session-list-action"
            title={find.draft ? t("Clear search") : t("Close")}
            aria-label={find.draft ? t("Clear search") : t("Close")}
            onClick={() => {
              if (!find.draft) return close();
              setSessionFind({ search: "" });
              input.current?.focus();
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </>
  );
}
export function SessionEmpty({
  filtering,
  loading,
  noneMatch,
}: {
  filtering: boolean;
  loading: boolean;
  noneMatch: boolean;
}) {
  const t = useT();
  return (
    <div className="hud-session-empty" role="status">
      {loading
        ? t("Loading sessions")
        : filtering || noneMatch
          ? t("No sessions match")
          : t("No sessions yet")}
      {filtering && (
        <button
          type="button"
          onClick={() =>
            setSessionFind({
              filter: "all",
              search: "",
              focus: null,
              allTime: true,
            })
          }
        >
          {t("Clear filter")}
        </button>
      )}
    </div>
  );
}
