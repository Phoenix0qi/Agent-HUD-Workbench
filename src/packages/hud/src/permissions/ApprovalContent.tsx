import type {
  Approval,
  RequestDecision,
  RequestDelivery,
} from "@agent-hud/protocol";
import { useState } from "react";
import { ArrowUpRight, RotateCcw } from "lucide-react";
import RequestActions from "../RequestActions";
import { cardColumn } from "../card-column";
import { CardButton } from "./CardButton";
import {
  PermissionClosedRow,
  PermissionRowHead,
  WaitingHeader,
} from "../IslandNews";
import type { Session } from "@agent-hud/protocol";
import { sessionProjectTitle, shortenHomePath } from "../project-path";
import { questionProject } from "../alerts/conversation-label";
import { alertText } from "../tokens";
import { useGround } from "../ground";
import { useT } from "@agent-hud/ui/format-context";

export function RequestDeliveryNotice({
  delivery,
  light = false,
}: {
  delivery: RequestDelivery | undefined;
  light?: boolean;
}) {
  // The warning's peach on an opaque ground, as before; its see-through
  // shade where the desktop shows through.
  const ground = useGround(light);
  const color = ground.seeThrough ? alertText("warning", ground) : "#d99a69";
  const t = useT();
  if (!delivery) return null;
  return (
    <p
      role={delivery.state === "failed" ? "alert" : "status"}
      style={{
        margin: "12px 0 0",
        paddingTop: 10,
        borderTop: "1px solid currentColor",
        borderColor: "#a7794a30",
        color,
        fontSize: 11,
        lineHeight: 1.5,
        overflowWrap: "anywhere",
      }}
    >
      <strong style={{ fontWeight: 550 }}>{delivery.source} · </strong>
      {delivery.state === "failed"
        ? t("The response could not be delivered to the client.")
        : t("Delivery is unconfirmed. Check the client.")}
      {delivery.reason && <span> {delivery.reason}</span>}
    </p>
  );
}

/** The open request's way back to its session, as the reply card's. */
function BackToSession({
  open,
  light,
}: {
  open: () => Promise<boolean>;
  light: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const t = useT();
  const ink = (alpha: number) =>
    light ? `rgba(0,0,0,${alpha})` : `rgba(255,255,255,${alpha})`;
  return (
    <CardButton
      onClick={async () => {
        setFailed(false);
        if (!(await open())) setFailed(true);
      }}
      title={failed ? t("Couldn't return to session. Try again.") : undefined}
      edge={ink(0.18)}
      color={ink(0.6)}
      style={{ whiteSpace: "nowrap", flexShrink: 0 }}
    >
      {failed ? (
        <RotateCcw size={9} strokeWidth={2.6} />
      ) : (
        <ArrowUpRight size={9} strokeWidth={2.6} />
      )}
      {failed ? t("Retry session") : t("Return to session")}
    </CardButton>
  );
}

export function ApprovalContent({
  sessions,
  requests,
  selected,
  select,
  decide,
  openSettings,
  backToSession,
  light,
}: {
  sessions: Session[];
  requests: Approval[];
  selected: Approval;
  select: (id: string) => void;
  decide?: (id: string, decision: RequestDecision) => void | Promise<void>;
  /** Settings, on a page such as "agents/claude", with the HUD put away. */
  openSettings?: (page: string) => void;
  /** A request's way back to its session, false when it fails; none where
   * its session cannot be reached. */
  backToSession?: (request: Approval) => (() => Promise<boolean>) | undefined;
  light: boolean;
}) {
  const t = useT();
  const tertiary = light ? "rgba(0,0,0,0.38)" : "rgba(255,255,255,0.38)";
  const cardSurface = light ? "rgba(0,0,0,0.035)" : "rgba(255,255,255,0.045)";

  return (
    <div className="hud-approval-content" style={cardColumn(0)}>
      <WaitingHeader
        questions={requests.every((r) => r.kind === "question")}
        count={requests.length}
        padding="0 4px 8px"
        light={light}
      />
      <div style={cardColumn(2)}>
        {requests.map((request) => {
          const contextPath = shortenHomePath(request.path ?? request.cwd);
          const session =
            request.kind === "question" && request.sessionId
              ? sessions.find(
                  (s) =>
                    s.id === request.sessionId && s.source === request.source,
                )
              : undefined;
          const project =
            request.kind === "question"
              ? questionProject(request, session, t("Unassigned"))
              : null;
          const back =
            request.id === selected.id ? backToSession?.(request) : undefined;
          const headerBack = request.kind === "question" ? undefined : back;
          return request.id === selected.id ? (
            <div
              key={request.id}
              className="hud-open-request"
              style={{
                ...cardColumn(9),
                borderRadius: 10,
                padding: 10,
                background: cardSurface,
              }}
            >
              <PermissionRowHead request={request} open light={light} />
              {(project || contextPath || headerBack) && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    minWidth: 0,
                  }}
                >
                  <span
                    data-conversation-project={project ? "" : undefined}
                    title={
                      project
                        ? session
                          ? sessionProjectTitle(session, t("Unassigned"))
                          : (request.sessionCwd ?? request.cwd ?? undefined)
                        : (contextPath ?? undefined)
                    }
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: 11,
                      fontVariantNumeric: "tabular-nums",
                      color: "var(--ah-muted, " + tertiary + ")",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {project ?? contextPath}
                  </span>
                  {headerBack && (
                    <BackToSession open={headerBack} light={light} />
                  )}
                </div>
              )}
              {/* A request whose questions change is a new card. */}
              <RequestActions
                key={JSON.stringify([
                  request.source,
                  request.sessionId,
                  request.id,
                  request.questions,
                ])}
                request={request}
                light={light}
                onReturnToWindow={
                  request.kind === "question" ? back : undefined
                }
                onOpenSettings={openSettings}
                onDecision={
                  decide
                    ? (decision) => decide(request.id, decision)
                    : undefined
                }
              />
            </div>
          ) : (
            <PermissionClosedRow
              key={request.id}
              request={request}
              onSelect={() => select(request.id)}
              light={light}
            />
          );
        })}
      </div>
    </div>
  );
}
