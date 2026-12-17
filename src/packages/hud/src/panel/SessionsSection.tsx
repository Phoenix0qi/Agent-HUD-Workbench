import { Fragment } from "react";
import { SessionTree } from "./SessionTree";
import { sessionStatus } from "@agent-hud/ui/lib/session-status";
import { ProjectReadNotice } from "./ProjectRead";
import { QuietChoice } from "./TaskAlarm";
import { DispatchList } from "./DispatchList";
import { SessionTokens, SyncSessionUsage } from "./SessionTokens";
import { LocalPinButton, PinButton } from "./PinnedSessions";
import type { MouseEvent } from "react";
import { ArrowUpRight } from "lucide-react";
import { highlightMatch, DraftMark, sessionCaption } from "./SessionText";
import { SessionToolbar, SessionEmpty } from "./SessionToolbar";
import type { PanelLayout, Session, Snapshot } from "@agent-hud/protocol";
import { useFormat, useT } from "@agent-hud/ui/format-context";
import { usePanelServices } from "../PanelContext";
import { noButtonChrome, palette, type Logo } from "./theme";
import { useGround } from "../ground";
import { useListedSessions } from "./listed-sessions";
import {
  toggleInlineSession,
  useInlineSessionSelection,
} from "./inline-session-state";

import { SessionScrollPages } from "./SessionScrollPages";
import { ProjectSessionList } from "./ProjectSessionList";
import { useSessionQuery } from "./useSessionQuery";
import { trackRowDoubleClick } from "./session-row-click";
import { isLocated } from "./session-find";
import { projectFolders } from "./project-folders";
import { useSessionRead, SessionStatus } from "./SessionRead";

export function SourceSessions({
  snapshot,
  focusVendor,
  light,
  Logo,
  onStats,
  layout = {},
  active = true,
  bare = false,
}: {
  snapshot: Snapshot;
  focusVendor?: string;
  light: boolean;
  Logo: Logo;
  onStats?: () => void;
  layout?: PanelLayout["sessions"];
  bare?: boolean;
  active?: boolean;
}) {
  const t = useT();
  const { language } = useFormat();
  const services = usePanelServices();
  const listed = useListedSessions();
  const selected = useInlineSessionSelection();

  const colors = palette(useGround(light));
  const chat = Boolean(services?.chat);
  const pictureKey = services?.pictureProjectKey;
  const {
    preferences,
    board,
    pins,
    localPins,
    managed,
    pinnedProjects,
    find,
    search,
    filtering,
    limit,
    sessionWindow,
    pageKey,
    refreshingPins,
    viewportKey,
    params,
    revision,
    query,
    rows,
    total,
    noneMatch,
    retry,
  } = useSessionQuery(
    snapshot,
    focusVendor,
    layout,
    chat,
    Boolean(pictureKey),
    active,
  );
  const foldAll = projectFolders(
    rows,
    query.data?.projectCounts,
    pins,
    filtering,
  );
  const read = useSessionRead(managed && active, viewportKey);
  const showDetails = (session?: Session) => {
    if (session) read.markRead(session);
    if (listed)
      listed.openStats({
        tab: "sessions",
        ...(session ? { sessionId: session.id, source: session.source } : {}),
      });
    else if (session && services?.selectSession)
      services.selectSession(session);
    else onStats?.();
  };
  const click = (event: MouseEvent<HTMLButtonElement>, session: Session) => {
    if (!chat) return showDetails(session);
    if (event.detail > 1) return;
    trackRowDoubleClick(event.nativeEvent, event.currentTarget, () =>
      showDetails(session),
    );
    read.markRead(session);
    toggleInlineSession(session);
  };
  const row = (session: Session, project?: string, projectKey?: string) => {
    const title = session.title || t("(untitled session)");
    const outcome =
      session.state === "idle" ? session.liveFacts?.outcome : null;
    const status = sessionStatus(session, t);
    const hint = chat
      ? t("Click to open or close chat. Double-click for details.")
      : t("Show session details");
    const { time, full } = sessionCaption(
      session,
      title,
      status,
      hint,
      language,
    );
    return (
      <Fragment key={JSON.stringify([session.source, session.id])}>
        <div
          className="hud-session-row"
          data-pin-project={projectKey}
          data-located={isLocated(find.locate, session) || undefined}
          data-outcome={outcome || undefined}
          {...read.rowProps(session)}
          data-state={session.state}
        >
          <button
            type="button"
            className="hud-session-item"
            aria-haspopup={managed && active ? "menu" : undefined}
            data-state={session.state ?? "unverified"}
            disabled={!chat && !listed && !onStats && !services?.selectSession}
            aria-pressed={
              chat
                ? selected?.kind === "session" &&
                  selected.id === session.id &&
                  selected.source === session.source
                : undefined
            }
            title={full}
            onClick={(e) => click(e, session)}
            onDoubleClick={chat ? () => showDetails(session) : undefined}
          >
            <Logo source={session.source} size={16} light={light} />
            <span className="hud-session-copy">
              {project && (
                <small className="hud-session-project-label">{project}</small>
              )}
              <span className="hud-session-line">
                {chat && <DraftMark session={session} />}
                <span className="hud-session-title">
                  {highlightMatch(title, search)}
                </span>
              </span>
              {session.titleHint && (
                <small className="hud-session-hint">
                  {highlightMatch(session.titleHint, search)}
                </small>
              )}
            </span>
            <SessionStatus
              status={status}
              session={session}
              unread={read.unread(session)}
            />
            <span className="hud-session-measure">
              {time}
              {managed && <SessionTokens session={session} />}
            </span>
          </button>
          {chat && !board && read.toggle(session, title)}
          {chat && <LocalPinButton session={session} />}
          {chat && <PinButton session={session} pins={pins} />}
          {chat && (listed || services?.selectSession || onStats) && (
            <button
              type="button"
              className="hud-session-details"
              title={t("Show session details")}
              aria-label={t("Show session details") + " · " + title}
              onClick={() => showDetails(session)}
            >
              <ArrowUpRight size={15} aria-hidden />
            </button>
          )}
        </div>
        {!!session.childCount && !pictureKey && !board && (
          <SessionTree
            path={[session]}
            active={active}
            revision={revision}
            onDetails={chat ? undefined : showDetails}
          />
        )}
      </Fragment>
    );
  };
  const groups = (loaded: Session[], partial: boolean) => (
    <>
      {chat && !pictureKey && (
        <SyncSessionUsage
          revealRow={refreshingPins ? undefined : row}
          rows={loaded}
          rowsRevision={query.data?.revision}
          snapshotRows={snapshot.sessions}
          revision={snapshot.sessionsRevision}
          active={active}
        />
      )}
      {board && loaded.length ? (
        <DispatchList
          board={board}
          row={row}
          labels={query.data?.projectLabels}
        />
      ) : loaded.length || (!board && query.data?.projectCatalog?.length) ? (
        <ProjectSessionList
          rows={loaded}
          counts={query.data?.projectCounts}
          catalog={query.data?.projectCatalog}
          activity={managed ? query.data?.projectActivity : undefined}
          projectSources={query.data?.projectSources}
          {...{ Logo, light }}
          labels={query.data?.projectLabels}
          {...{
            pins,
            localPins,
            pinnedProjects,
            partial,
            preferences,
            filtering,
            managed,
            pictureKey,
            row,
          }}
        />
      ) : (
        !query.error &&
        !find.locate && (
          <SessionEmpty
            loading={
              Boolean(board?.loading) || (!query.data && query.available)
            }
            filtering={filtering}
            noneMatch={noneMatch}
          />
        )
      )}
    </>
  );
  return (
    <section
      className="hud-source-sessions"
      data-managed={managed}
      data-light={light}
      inert={Boolean(pictureKey)}
      style={{
        paddingTop: bare ? 0 : "var(--hud-divided-gap,8px)",
        boxShadow: bare ? undefined : "inset 0 1px 0 " + colors.divider,
        fontSize: "calc(12px * var(--hud-text-factor, 1))",
        color: colors.text,
      }}
    >
      <SessionToolbar
        board={board}
        managed={managed}
        onFoldAll={
          rows.length && find.draft === find.search ? foldAll : undefined
        }
        chat={chat}
        days={sessionWindow.days}
        title={snapshot.mode === "demo" ? t("Demo sessions") : t("Sessions")}
        canOpen={Boolean(listed || onStats)}
        showDetails={() => showDetails()}
        counts={query.data?.stateCounts}
        error={Boolean(query.error)}
      />
      {chat && !pictureKey && active && <ProjectReadNotice />}
      {read.menu}
      {board && <QuietChoice />}
      {managed ? (
        <SessionScrollPages
          key={pageKey}
          refreshingPins={refreshingPins}
          viewportKey={viewportKey}
          busy={find.draft !== find.search}
          {...{ params, rows, active }}
          revision={revision}
          next={board ? undefined : query.data?.nextOffset}
        >
          {groups}
        </SessionScrollPages>
      ) : (
        <div>{groups(rows, rows.length < total)}</div>
      )}
      {chat && query.error && (
        <button
          type="button"
          className="hud-session-list-action"
          title={query.error}
          onClick={retry}
        >
          {t("Retry")}
        </button>
      )}
      {!managed && total > limit && (
        <button
          type="button"
          style={noButtonChrome}
          disabled={!onStats && !listed}
          onClick={() => showDetails()}
        >
          {t("+{{number}} more", { number: total - limit })}
        </button>
      )}
    </section>
  );
}
