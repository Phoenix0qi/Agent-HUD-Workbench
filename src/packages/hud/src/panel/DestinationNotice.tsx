import type { InspectTarget } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { clientDisplayName } from "../IslandNews";
import type { useChatDestinations } from "./chat-destinations";
import { busyRead } from "./destination-state";

export function DestinationNotice({
  listing: { targets, error, reading, retry },
  target,
  eligible,
  reason,
  inline,
  delivered,
}: {
  listing: ReturnType<typeof useChatDestinations>;
  target: InspectTarget;
  eligible: boolean;
  reason?: string | null;
  inline: boolean;
  delivered?: boolean;
}) {
  const t = useT();
  const isNew = target.kind === "new";
  const pending = isNew && targets?.catalogPending;
  const refreshing = !isNew && busyRead(error);
  if (refreshing && eligible && delivered) return null;
  let message = error;
  if (refreshing && eligible) {
    message = t(
      "Refreshing session status. The recipient will be checked on send.",
    );
  } else if ((!error || refreshing) && targets) {
    message = "";
    if (targets.demo) {
      if (inline)
        message = t(
          "Sample data. You can draft here. Switch to live mode to send.",
        );
    } else if (pending) {
      message = t("Updating the project list…");
    } else if (!eligible) {
      message = isNew
        ? target.folder && targets.starts.length
          ? t("This project is unavailable for the selected agent.")
          : t("No client is available to start a session.")
        : reason ||
          t("{{client}} cannot receive replies in this session.", {
            client: clientDisplayName(target.client),
          });
    }
  } else if (busyRead(error)) {
    message = t("Agent HUD is busy. Retrying automatically…");
  }
  if (!message) return null;
  return (
    <p className="inline-chat-status" role="status">
      {message}
      {!targets?.demo &&
        ((error && !refreshing) || pending || (isNew && !eligible)) && (
          <button type="button" disabled={reading} onClick={retry}>
            {t("Retry")}
          </button>
        )}
    </p>
  );
}
