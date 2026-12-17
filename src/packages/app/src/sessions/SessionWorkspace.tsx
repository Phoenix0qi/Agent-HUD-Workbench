import { withProjectCatalog } from "./workspace-catalog";
import { useMemo } from "react";
import { useRestoredProject } from "../lib/statistics-layout";
import { Files, FolderOpen, MessageSquare, Plus, Search } from "lucide-react";
import {
  SessionChatPane,
  useChatDestinations,
} from "@agent-hud/hud/SessionChatPane";
import { useT } from "@agent-hud/ui/format-context";
import type { NativeMethod, Session, Snapshot } from "@agent-hud/protocol";
import { hudSessionChat } from "../lib/hud-session-chat";
import {
  useLocalPins,
  isSessionPinned,
  sessionKey,
} from "@agent-hud/hud/session-pins";
import { WorkspaceWatch, WatchButton, useWatchedRows } from "./WorkspaceWatch";
import { sessionLocation } from "@agent-hud/hud/project-path";
import { currentSessionRows } from "../lib/session-pages";
import { useWatchList } from "./workspace-watch";
import { WorkspaceSession } from "./WorkspaceSession";
import { useUnreadSessions } from "./SessionRead";
import { SessionStates } from "./SessionStates";
import { sessionClient } from "../lib/sessions";
import { useSessions } from "../lib/use-sessions";
import { useSelectedSession } from "../lib/use-selected-session";
import "./session-workspace.css";
import { BrowserAccess } from "./BrowserAccess";
import {
  workspaceQuery,
  workspaceMatches,
  workspaceRows,
  projectOption,
  unassigned,
  workspaceTotals,
  type WorkspaceFilters,
} from "./workspace-filters";

type Choice = { id: string; source?: string; title?: string };
type Action = (
  method: NativeMethod,
  params?: Record<string, unknown>,
) => Promise<unknown>;

export default function SessionWorkspace({
  filters,
  onFilter,
  snapshot,
  action,
  active,
  light,
  selected,
  newSession,
  onSelect,
  onNew,
  onClear,
  onRecords,
}: {
  filters: WorkspaceFilters;
  onFilter: (filters: WorkspaceFilters) => void;
  snapshot: Snapshot;
  action: Action;
  active: boolean;
  light: boolean;
  selected: Choice | null;
  newSession: boolean;
  onSelect: (session: Choice) => void;
  onNew: () => void;
  onClear: () => void;
  onRecords: (session: Choice) => void;
}) {
  const t = useT();
  const { project, search } = filters;
  const watch = useWatchList(snapshot.mode === "live");
  const stored = useLocalPins();
  const pins = snapshot.mode === "demo" ? [] : stored;
  const query = workspaceQuery(filters, pins, useUnreadSessions());
  const sessions = useSessions(
    { ...query, includeProjectCatalog: true },
    snapshot.sessionsRevision ?? 0,
    active,
    action,
    "workspace",
  );
  const projectPage = useMemo(
    () => withProjectCatalog(sessions.page),
    [sessions.page],
  );
  const page =
    projectPage && workspaceMatches(filters, projectPage.key)
      ? projectPage
      : null;
  const counts = sessions.error
    ? undefined
    : workspaceTotals(filters, sessions.page);
  useRestoredProject(
    page,
    active && snapshot.indexing?.complete !== false,
    project,
    () => onFilter({ ...filters, project: "" }),
  );
  const destinations = useChatDestinations(
    hudSessionChat,
    active && !newSession,
  );
  const recipients = useMemo(
    () =>
      new Map(
        (destinations.targets?.sessions ?? []).map((row) => [
          JSON.stringify([row.client, row.id]),
          row,
        ]),
      ),
    [destinations.targets],
  );
  const matches = (session: Session) =>
    session.id === selected?.id &&
    (!selected.source || session.source === selected.source);
  const known =
    watch.list.length || selected ? currentSessionRows(snapshot, page) : [];
  const watched = useWatchedRows(
    watch,
    known,
    snapshot,
    active && snapshot.mode !== "demo",
    action,
  );
  const watchedPin = watch.list.find(
    (pin) => pin.id === selected?.id && pin.source === selected.source,
  );
  const watchedRow = watchedPin && watched.rows.get(sessionKey(watchedPin));
  const picked = useSelectedSession(
    newSession ? null : selected,
    watchedRow ? [watchedRow] : known,
    snapshot.sessionsRevision ?? 0,
    active && !watchedPin && !!sessions.page,
    action,
  );
  const source = picked?.source ?? selected?.source;
  const selection = newSession
    ? { kind: "new" as const }
    : selected && source
      ? {
          kind: "session" as const,
          id: selected.id,
          source,
          title: picked?.title || selected.title || selected.id,
          ...sessionLocation(picked),
        }
      : null;
  const demos = snapshot.mode === "demo";
  return (
    <section className="session-workspace" aria-label={t("Workspace")}>
      <aside className="workspace-sidebar">
        <div className="workspace-controls">
          <div className="workspace-heading">
            <h2>{t("Sessions")}</h2>
            {hudSessionChat?.openBrowser && !demos && <BrowserAccess />}
            {hudSessionChat && !demos && (
              <button
                type="button"
                onClick={onNew}
                title={t("New session")}
                aria-label={t("New session")}
              >
                <Plus size={17} />
              </button>
            )}
          </div>
          <label>
            <FolderOpen size={15} />
            <select
              aria-label={t("Project")}
              value={project}
              onChange={(e) => {
                onFilter({ ...filters, project: e.currentTarget.value });
                onClear();
              }}
            >
              <option value="">{t("All projects")}</option>
              {project &&
                project !== unassigned &&
                !projectPage?.projects.includes(project) && (
                  <option value={project}>{project}</option>
                )}
              {(projectPage?.projects ?? [])
                .filter((path): path is string => !!path)
                .map((path) => (
                  <option key={path} value={path}>
                    {projectOption(path, path, projectPage, t)}
                  </option>
                ))}
              {(project === unassigned ||
                projectPage?.projects.includes(null)) && (
                <option value={unassigned}>
                  {projectOption(null, "", sessions.page, t)}
                </option>
              )}
            </select>
          </label>
          <label>
            <Search size={15} />
            <input
              type="search"
              aria-label={t("Search sessions")}
              placeholder={t("Search sessions or paths")}
              value={search}
              onChange={(e) =>
                onFilter({ ...filters, search: e.currentTarget.value })
              }
            />
          </label>
          <SessionStates
            workspace
            counts={counts}
            value={filters.state}
            change={(state) => onFilter({ ...filters, state })}
          />
        </div>
        <div className="workspace-list">
          {sessions.error && (
            <div role="alert">
              {sessions.error}{" "}
              <button type="button" onClick={sessions.retry}>
                {t("Retry")}
              </button>
            </div>
          )}
          {page &&
            workspaceRows(page.items, project, pins, page.nextOffset).map(
              (session) => {
                const key = sessionKey(session);
                return (
                  <WorkspaceSession
                    key={key}
                    session={session}
                    client={sessionClient(session, snapshot.providers)}
                    recipient={recipients.get(key)}
                    verified={recipients.has(key)}
                    demos={demos}
                    project={project}
                    watch={watch}
                    pinned={Boolean(project) && isSessionPinned(session, pins)}
                    selected={!newSession && matches(session)}
                    onSelect={onSelect}
                    onRecords={onRecords}
                  />
                );
              },
            )}
          {!sessions.error && !page && <p>{t("Reading local activity…")}</p>}
          {page && !page.items.length && <p>{t("No sessions match")}</p>}
          {page?.nextOffset != null && (
            <button
              type="button"
              disabled={
                sessions.loadingMore ||
                sessions.updating ||
                page.key !== JSON.stringify(query)
              }
              onClick={() => void sessions.loadMore()}
            >
              {t("Load more ({{remaining}} remaining)", {
                remaining: page.total - page.items.length,
              })}
            </button>
          )}
        </div>
      </aside>
      <section className="workspace-chat">
        {demos && (
          <p className="workspace-demo-note">
            {t("Sample data. You can draft here. Switch to live mode to send.")}
          </p>
        )}
        {selection?.kind === "session" && (
          <header className="workspace-tools">
            {!demos && <WatchButton watch={watch} session={selection} />}
            <button type="button" onClick={() => onRecords(selection)}>
              <Files size={15} />
              {t("Full session record")}
            </button>
          </header>
        )}
        {selection && hudSessionChat ? (
          <SessionChatPane
            key={
              selection.kind === "new"
                ? JSON.stringify(["new", project])
                : JSON.stringify([selection.source, selection.id])
            }
            selection={selection}
            service={hudSessionChat}
            active={active}
            light={light}
            preferredFolder={project}
            onStarted={onSelect}
          />
        ) : (
          <div className="workspace-empty">
            <MessageSquare size={24} />
            <p>{t("Choose a session to read or reply.")}</p>
          </div>
        )}
      </section>
      {!demos && watch.list.length > 0 && (
        <WorkspaceWatch
          watch={watch}
          watched={watched}
          snapshot={snapshot}
          selected={selection?.kind === "session" ? selection : null}
          onSelect={onSelect}
        />
      )}
    </section>
  );
}
