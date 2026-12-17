import type { ReactNode } from "react";
import { ArrowUp } from "lucide-react";
import { useT } from "@agent-hud/ui/format-context";
import "./chat-send-actions.css";

export function ChatSendActions({
  windowButton,
  status,
  running,
  immediate,
  onQueue,
  disabled,
  sending,
  label,
}: {
  windowButton?: ReactNode;
  status: string;
  running: boolean;
  immediate: boolean;
  onQueue?: () => void;
  disabled: boolean;
  sending: boolean;
  label: string;
}) {
  const t = useT();
  const primary =
    !running || sending
      ? label
      : immediate
        ? t("Send follow-up")
        : t("Queue message");
  const hint = immediate
    ? t(
        "Add to the current turn if supported, otherwise queue for the next turn",
      )
    : t("Queue for the next turn");
  return (
    <div className="inline-chat-compose-actions" data-running={running}>
      {windowButton}
      {status ? (
        <small className="inline-chat-receipt" role="status" title={status}>
          {status}
        </small>
      ) : (
        !onQueue && <small>Ctrl + Enter</small>
      )}
      {onQueue && (
        <button
          type="button"
          className="inline-chat-queue"
          title={t("Queue for the next turn")}
          disabled={disabled}
          onClick={onQueue}
        >
          {t("Queue message")}
        </button>
      )}
      <button
        type="submit"
        disabled={disabled}
        title={running ? hint + " (Ctrl + Enter)" : undefined}
      >
        <ArrowUp size={13} />
        {primary}
      </button>
    </div>
  );
}
