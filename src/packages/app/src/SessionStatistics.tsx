import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useRestoredProject } from "./lib/statistics-layout";
import { useFormat, useT } from "@agent-hud/ui/format-context";
import { useSessionDetail, useSessions } from "./lib/use-sessions";
import { useSelectedSession } from "./lib/use-selected-session";
import { currentSessionRows } from "./lib/session-pages";
import {
  SessionRecordActions,
  SessionRecordChat,
} from "./sessions/SessionRecordActions";
import { hudSessionChat } from "./lib/hud-session-chat";
import "./sessions/session-workspace.css";
import type { NativeMethod, Session, Snapshot } from "@agent-hud/protocol";
import { SessionAside } from "./sessions/SessionAside";
import { NoSessionPicked, SessionBackBar } from "./sessions/SessionBackBar";
import { SessionColumns } from "./sessions/SessionColumns";
import { SessionDetailBody } from "./sessions/SessionDetailBody";
import { SessionList } from "./sessions/SessionList";
import {
  SessionListControls,
  useRecordQuery,
} from "./sessions/SessionListControls";
import { ALL, themeFor } from "./sessions/SessionTheme";
import { sessionColumns, type Pick } from "./sessions/session-layout";
import { usePageWidth } from "./sessions/use-page-width";

interface SessionStatisticsProps {
  snapshot: Snapshot;
  /** The window's look (App's theme): with Match screen on, the look of the screen the window is on. */
  light: boolean;
  active?: boolean;
  action: (
    method: NativeMethod,
    params?: Record<string, unknown>,
  ) => Promise<unknown>;
  initialSession?: {
    id: string;
    source?: string;
    title?: string;
    view?: "chat" | "record";
  } | null;
  onChat: (session: Session) => void;
  onClearSelection?: () => void;
}

/** The native Sessions page: the list, a picked session, and what was
 * picked in that session (a turn or a sub-agent), in as many columns as the
 * window holds. */
export default function SessionStatistics({
  snapshot,
  light,
  action,
  active = true,
  initialSession = null,
  onChat,
  onClearSelection,
}: SessionStatisticsProps) {
  const [query, setQuery] = useState("");
  const filters = useRecordQuery(snapshot.mode === "live", query);
  const {
    arrangement,
    setArrangement,
    project,
    setProject,
    source,
    setSource,
  } = filters;
  const [flipped, setFlipped] = useState<Set<number>>(() => new Set());
  const [selection, setSelection] = useState(initialSession);
  const [view, setView] = useState<"chat" | "record">(
    initialSession?.view ?? "record",
  );
  const selectedId = selection?.id ?? null;
  const [pick, setPick] = useState<Pick | null>(null);
  const actionRef = useRef(action);
  actionRef.current = action;
  useEffect(() => {
    if (!initialSession) return;
    setSelection(initialSession);
    setView(initialSession.view ?? "record");
    setPick(null);
  }, [initialSession]);
  const { language } = useFormat();
  const theme = themeFor(light, language);
  const t = useT();
  const now = Date.parse(snapshot.generatedAt);
  const revision =
    snapshot.sessionsRevision ?? (snapshot.mode === "demo" ? now : 0);
  const list = useSessions(filters.query, revision, active, action);
  useRestoredProject(
    list.page,
    active &&
      snapshot.indexing?.complete !== false &&
      list.page?.key === JSON.stringify(filters.query),
    project,
    () => setProject(ALL),
    source,
    () => setSource(ALL),
  );
  const known = selection ? currentSessionRows(snapshot, list.page) : [];
  const observed = useSelectedSession(
    selection,
    known,
    revision,
    active && !!list.page,
    action,
  );
  const turn = pick?.kind === "turn" ? pick.id : null;
  const state = useSessionDetail(
    selectedId,
    observed,
    active && (view === "record" || !(selection?.source || observed?.source)),
    action,
    turn,
    selection?.source ?? observed?.source,
  );
  const { detail } = state;
  const selected = observed ?? detail?.session;
  const chatSource = selected?.source ?? selection?.source;
  const parent =
    detail?.parent !== undefined
      ? detail.parent
      : selected?.parentId
        ? known.find((session) => session.id === selected.parentId)
        : null;
  /** Shows a session (none: the list), with `next` open beside it. */
  const show = (
    id: string | null,
    next: Pick | null = null,
    source?: string,
  ) => {
    setSelection(id ? { id, source } : null);
    setView("record");
    setPick(next);
    if (!id) onClearSelection?.();
  };
  // A step back closes the pick first, then goes to the parent or the list.
  const back = () =>
    pick ? setPick(null) : show(parent?.id ?? null, null, parent?.source);
  const backRef = useRef(back);
  backRef.current = back;
  useEffect(() => {
    if (!selectedId || !active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey && event.key === "[") {
        event.preventDefault();
        backRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, active]);
  const { ref, width } = usePageWidth<HTMLElement>(active);
  const {
    layout,
    shown,
    tracks,
    list: listRows,
  } = sessionColumns(width, Boolean(selectedId), Boolean(pick));
  const split = layout !== "one";
  // One column at a time scrolls the window: a pick opens at its top.
  useEffect(() => {
    if (active && !split && pick) document.scrollingElement?.scrollTo(0, 0);
  }, [split, pick?.kind, pick?.id]);
  const open = (id: string, source: string) =>
    actionRef.current("open_session", { id, source });

  const listColumn = (
    <>
      <SessionListControls
        state={filters.state}
        onState={filters.onState}
        arrangement={arrangement}
        onArrangement={setArrangement}
        source={source}
        onSource={setSource}
        project={project}
        onProject={setProject}
        query={query}
        onQuery={setQuery}
        page={list.page}
        theme={theme}
        stickyTop={split ? 0 : 44}
      />
      <SessionList
        list={list}
        arrangement={arrangement}
        filtering={Boolean(
          query || project !== ALL || source !== ALL || filters.state !== "all",
        )}
        now={now}
        providers={snapshot.providers}
        active={active}
        flipped={flipped}
        onFlip={(day) =>
          setFlipped((previous) => {
            const next = new Set(previous);
            if (next.has(day)) next.delete(day);
            else next.add(day);
            return next;
          })
        }
        onSelect={(id, source) => show(id, null, source)}
        theme={theme}
        selectedId={split ? selectedId : null}
        selectedSource={selection?.source}
        narrow={listRows > 0 && listRows < 500}
      />
    </>
  );
  // The session, under a way back: to the parent session, or (where the
  // list is not beside it) to the list, which a pick beside it hides.
  const listHidden = !shown.includes("list");
  const sessionColumn = selectedId ? (
    <>
      {(listHidden || parent) && (
        <SessionBackBar
          label={parent?.title ?? t("All sessions")}
          top={split ? 0 : 44}
          onBack={() =>
            parent
              ? show(parent.id, null, parent.source)
              : split
                ? setPick(null)
                : show(null)
          }
          theme={theme}
        />
      )}
      {chatSource && (
        <SessionRecordActions
          view={view}
          onChat={
            hudSessionChat
              ? () => {
                  setPick(null);
                  setView("chat");
                }
              : undefined
          }
          onRecord={() => setView("record")}
          onWorkspace={selected ? () => onChat(selected) : undefined}
          onReveal={
            snapshot.mode !== "demo" &&
            selected?.logPath &&
            !selected.desktopProject
              ? () =>
                  void action("open_session", {
                    id: selected.id,
                    source: selected.source,
                    revealLog: true,
                  }).catch((error) => state.setError(String(error)))
              : undefined
          }
        />
      )}
      {view === "chat" && hudSessionChat && chatSource ? (
        <SessionRecordChat
          openClient={action}
          active={active}
          light={light}
          demo={snapshot.mode === "demo"}
          id={selectedId}
          source={chatSource}
          title={selected?.title || selection?.title || selectedId}
          session={selected}
        />
      ) : (
        <SessionDetailBody
          session={selected}
          state={state}
          snapshot={snapshot}
          theme={theme}
          open={open}
          selectedEntry={turn}
          onEntry={(id) => setPick(id ? { kind: "turn", id } : null)}
          onSession={(id) => setPick({ kind: "session", id })}
          pickedSession={pick?.kind === "session" ? pick.id : null}
          turnBeside
          recordsFirst={
            initialSession?.view === "record" || initialSession?.view === "chat"
          }
        />
      )}
    </>
  ) : (
    <NoSessionPicked theme={theme} />
  );
  const pickColumn =
    pick && selectedId ? (
      <SessionAside
        pick={pick}
        session={selected}
        detail={detail}
        layout={layout}
        snapshot={snapshot}
        theme={theme}
        active={active}
        action={action}
        onClose={() => setPick(null)}
        onShift={(id) =>
          show(pick.id, { kind: "session", id }, selected?.source)
        }
      />
    ) : null;

  const contentStyle: CSSProperties = {
    color: `var(--statistics-text, ${theme.text})`,
    background: `var(--statistics-ground, ${theme.ground})`,
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif',
    fontSize: 13,
    lineHeight: 1.35,
    minWidth: 0,
    padding: "4px 22px 24px",
  };
  return (
    <SessionColumns
      sectionRef={ref}
      label={t("Session statistics")}
      style={contentStyle}
      split={split}
      shown={shown}
      tracks={tracks}
      pickKey={pick ? `${pick.kind}:${pick.id}` : ""}
      theme={theme}
      columns={{ list: listColumn, session: sessionColumn, pick: pickColumn }}
    />
  );
}
