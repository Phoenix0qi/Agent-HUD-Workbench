import { Button } from "@agent-hud/ui/components/button";
import { useT } from "@agent-hud/ui/format-context";
import {
  SessionChatPane,
  ReturnToWindowButton,
} from "@agent-hud/hud/SessionChatPane";
import {
  sessionLocation,
  type SessionLocation,
} from "@agent-hud/hud/project-path";
import { hudSessionChat } from "../lib/hud-session-chat";

export function SessionRecordChat({
  active,
  light,
  demo,
  id,
  source,
  title,
  session,
  openClient,
}: {
  active: boolean;
  light: boolean;
  demo: boolean;
  id: string;
  source: string;
  title: string;
  session?: SessionLocation;
  openClient?: (
    method: "open_session",
    params: Record<string, unknown>,
  ) => Promise<unknown>;
}) {
  const t = useT();
  if (!hudSessionChat) return null;
  return (
    <div className="session-detail-chat">
      {demo && (
        <p className="workspace-demo-note">
          {t("Sample data. You can draft here. Switch to live mode to send.")}
        </p>
      )}
      <SessionChatPane
        key={JSON.stringify([source, id])}
        service={hudSessionChat}
        windowButton={
          !demo &&
          openClient && (
            <ReturnToWindowButton
              key={JSON.stringify([source, id])}
              id={id}
              source={source}
              openClient={async (id, source) => {
                const opened = (await openClient("open_session", {
                  id,
                  source,
                  clientOnly: true,
                })) as { opened?: boolean } | null;
                return opened?.opened === true;
              }}
              color="var(--chat-ink)"
              edge="var(--chat-border)"
            />
          )
        }
        active={active}
        light={light}
        selection={{
          kind: "session",
          id,
          source,
          title,
          ...sessionLocation(session),
        }}
      />
    </div>
  );
}

export function SessionRecordActions({
  view,
  onChat,
  onRecord,
  onWorkspace,
  onReveal,
}: {
  view: "record" | "chat";
  onChat?: () => void;
  onRecord: () => void;
  onWorkspace?: () => void;
  onReveal?: () => void;
}) {
  const t = useT();
  return (
    <div className="session-record-actions">
      <Button
        size="sm"
        variant={view === "record" ? "secondary" : "ghost"}
        aria-pressed={view === "record"}
        onClick={onRecord}
      >
        {t("Full session record")}
      </Button>
      {onChat && (
        <Button
          size="sm"
          variant={view === "chat" ? "secondary" : "ghost"}
          aria-pressed={view === "chat"}
          onClick={onChat}
        >
          {t("Session conversation")}
        </Button>
      )}
      {onWorkspace && (
        <Button size="sm" variant="ghost" onClick={onWorkspace}>
          {t("Workspace")}
        </Button>
      )}
      {onReveal && (
        <Button size="sm" variant="ghost" onClick={onReveal}>
          {t("Reveal log")}
        </Button>
      )}
    </div>
  );
}
