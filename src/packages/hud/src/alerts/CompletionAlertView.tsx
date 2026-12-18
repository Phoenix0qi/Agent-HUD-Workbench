import { useState } from "react";
import {
  ChartNoAxesColumn,
  MessageSquareText,
  PanelsLeftRight,
  X,
} from "lucide-react";
import { returnToSession } from "../panel/return-to-session";
import { replyHistory } from "../panel/reply-history";
import { showReadSyncFailure } from "../panel/ProjectRead";
import { useSessionFind } from "../panel/session-find";
import { isPanelManuallyLocked } from "../panel/workbench-layout";
import "./completion.css";
import { reminderLabel, reminders } from "../panel/task-reminders";
import type { IslandEvent, Snapshot } from "@agent-hud/protocol";
import { usePanelServices } from "../PanelContext";
import { ReturnToWindowButton } from "../ReturnToWindowButton";
import { clientDisplayName, compactDuration } from "../IslandNews";
import { completionLabel } from "./conversation-label";
import { sessionProjectLabel, sessionProjectTitle } from "../project-path";
import { ReminderMark } from "./ReminderMark";
import { dateFormat } from "@agent-hud/ui/format";
import { alertFill, alertInk, alertText, onAlertFill } from "../tokens";
import { useGround } from "../ground";
import { cardColumn } from "../card-column";
import { CardButton } from "../permissions/CardButton";
import { useT } from "@agent-hud/ui/format-context";

export function CompletionAlertView({
  event,
  setReadingReply,
  snapshot,
  dismiss,
  onStats,
  handoff,
  light = false,
  botLogos = true,
}: {
  event: IslandEvent;
  setReadingReply?: (id: string | null) => void;
  snapshot: Snapshot;
  dismiss: (event?: React.MouseEvent<HTMLButtonElement>) => void;
  onStats?: () => void;
  handoff?: (callback?: () => void) => void;
  light?: boolean;
  botLogos?: boolean;
}) {
  const t = useT();
  const services = usePanelServices();
  const { locate } = useSessionFind(true);
  const [closeHover, setCloseHover] = useState(false);
  const session = snapshot.sessions.find(
    (s) => s.id === event.sessionId && s.source === event.source,
  );
  const client = clientDisplayName(event.source);
  const title = session?.title?.trim() || completionLabel(event, client);
  const location = session?.cwd ? session : { ...session, cwd: event.cwd };
  const project = sessionProjectLabel(location, t("Unassigned"));
  const clientAndModel = [
    title !== client && client,
    event.model !== "Unknown" && event.model,
  ]
    .filter(Boolean)
    .join(" · ");
  const ground = useGround(light);
  const ink = (alpha: number) => alertInk(alpha, ground);
  const turnAccent = alertFill("turn", ground);
  const turnText = alertText("turn", ground);
  const onTurnAccent = onAlertFill(ground);
  const canView = !!(
    event.sessionId?.trim() &&
    event.source.trim() &&
    services?.chat &&
    !services.pictureProjectKey
  );
  const followUp = !!locate && canView;
  const view = () => {
    if (!canView) return;
    const manual = replyHistory.manualActions(
      snapshot,
      services.chat?.setCodexReadState,
      () => showReadSyncFailure(!!snapshot.codexDesktopIds),
    );
    if (returnToSession(event, snapshot.sessions, title, manual)) dismiss();
  };

  const facts = session?.liveFacts;
  const sameTurn = !event.turnId || facts?.turnId === event.turnId;
  const startedRaw = event.id.startsWith("hud-local:")
    ? null
    : (event.startedAt ?? (sameTurn ? facts?.turnStartedAt : null));
  const started = startedRaw ? Date.parse(startedRaw) : NaN;
  const ended = Date.parse(event.at);
  // The compact queue holds the event as it first arrived. A later snapshot
  // can fill in its reply text while the same card is still on screen.
  const message =
    event.message ||
    snapshot.islandEvents?.items.find((item) => item.id === event.id)
      ?.message ||
    (sameTurn ? facts?.message : null);

  const openUsage = () => {
    dismiss();
    const run = () => {
      if (session && services?.selectSession) services.selectSession(session);
      else onStats?.();
    };
    if (handoff) handoff(run);
    else run();
  };

  return (
    <article
      className="hud-completion"
      data-next-reply={followUp || undefined}
      style={{
        ...(followUp ? {} : cardColumn(18)),
        fontSize: 12,
        color: "inherit",
      }}
      onPointerEnter={() => setReadingReply?.(event.id)}
      onPointerLeave={(e) => {
        if (!e.currentTarget.contains(document.activeElement))
          setReadingReply?.(null);
      }}
      onFocus={() => setReadingReply?.(event.id)}
      onBlur={(e) => {
        if (
          !e.currentTarget.contains(e.relatedTarget) &&
          !e.currentTarget.matches(":hover")
        )
          setReadingReply?.(null);
      }}
    >
      <header
        style={{ display: "flex", minWidth: 0, alignItems: "center", gap: 10 }}
      >
        <ReminderMark
          event={event}
          size={24}
          light={light}
          botLogos={botLogos}
        />
        <div style={{ flex: 1, ...cardColumn(3), minWidth: 0 }}>
          <strong
            data-conversation-title=""
            title={title}
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: ink(0.94),
              overflow: "hidden",
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflowWrap: "anywhere",
            }}
          >
            {canView ? (
              <button
                className="hud-reply-title"
                type="button"
                title={t("View in HUD") + " · " + title}
                onClick={view}
              >
                {title}
              </button>
            ) : (
              title
            )}
          </strong>
          {(project || clientAndModel) && (
            <span
              title={
                sessionProjectTitle(location, t("Unassigned")) || undefined
              }
              style={{
                fontSize: 11,
                color: ink(0.45),
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {project && <span data-conversation-project="">{project}</span>}
              {project && clientAndModel && " · "}
              {clientAndModel}
            </span>
          )}
        </div>
        <MessageSquareText size={12} strokeWidth={2.2} color={turnText} />
        <span style={{ color: turnText, fontSize: 12, fontWeight: 500 }}>
          {reminderLabel(event, t)}
        </span>
        <button
          type="button"
          aria-label={t("Dismiss reply")}
          title={t("Dismiss reply")}
          onClick={dismiss}
          onPointerEnter={() => setCloseHover(true)}
          onPointerLeave={() => setCloseHover(false)}
          style={{
            width: 24,
            height: 24,
            display: "grid",
            placeItems: "center",
            border: 0,
            borderRadius: 6,
            background: closeHover ? ink(0.08) : "transparent",
            color: ink(closeHover ? 0.92 : 0.65),
            cursor: "pointer",
          }}
        >
          <X size={10} strokeWidth={2.4} />
        </button>
      </header>
      {!followUp && message && (
        <p
          style={{
            margin: 0,
            fontSize: 12,
            lineHeight: "15px",
            color: ink(0.68),
            display: "-webkit-box",
            WebkitLineClamp: 4,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          {message}
        </p>
      )}
      {!followUp && (
        <div
          className="hud-reply-time"
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 4,
            fontSize: 11,
            fontVariantNumeric: "tabular-nums",
            color: ink(0.5),
          }}
        >
          <time>
            {dateFormat(undefined, {
              hour: "numeric",
              minute: "2-digit",
            }).format(new Date(event.at))}
          </time>
          {event.sessionId && services?.chat && snapshot.mode === "live" && (
            <span
              style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              {t("Remind me in")}
              {([10, 30] as const).map((minutes) => (
                <CardButton
                  key={minutes}
                  data-remind={minutes}
                  color={turnText}
                  edge={ink(0.15)}
                  aria-label={t("Remind me in {{minutes}} minutes", {
                    minutes,
                  })}
                  onClick={(e) => {
                    reminders.schedule(
                      { id: event.sessionId!, source: event.source },
                      minutes,
                    );
                    dismiss(e);
                  }}
                >
                  {t("{{minutes}}m", { minutes })}
                </CardButton>
              ))}
            </span>
          )}
          {Number.isFinite(started) && ended > started && (
            <span>{compactDuration((ended - started) / 1000)}</span>
          )}
        </div>
      )}
      <div className="hud-reply-actions">
        {!followUp && (
          <>
            <CardButton
              onClick={openUsage}
              edge={ink(0.18)}
              color={ink(0.6)}
              title={t("View token usage")}
              aria-label={t("View token usage")}
              style={{ whiteSpace: "nowrap" }}
            >
              <ChartNoAxesColumn size={13} />
              <span>{t("View token usage")}</span>
            </CardButton>
            <span style={{ flex: 1 }} />
            <ReturnToWindowButton
              id={snapshot.mode === "demo" ? undefined : event.sessionId}
              source={event.source}
              fill={canView ? undefined : turnAccent}
              edge={canView ? ink(0.18) : undefined}
              color={canView ? ink(0.88) : onTurnAccent}
              onOpened={() => {
                dismiss();
                if (!isPanelManuallyLocked()) handoff?.();
              }}
            />
          </>
        )}
        {canView && (
          <CardButton
            data-view-in-hud=""
            onClick={view}
            fill={turnAccent}
            color={onTurnAccent}
            style={{ fontWeight: 600 }}
            title={t("Show the session and its latest reply in the HUD")}
          >
            <PanelsLeftRight size={14} aria-hidden />
            {t("View in HUD")}
          </CardButton>
        )}
      </div>
    </article>
  );
}
