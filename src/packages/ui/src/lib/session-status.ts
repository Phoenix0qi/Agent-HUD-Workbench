import type { Session } from "@agent-hud/protocol";
import type { Translate } from "../format";

/** Only a finished turn may override idle. A stale finish cannot overwrite
 * a newer run or a prompt that still needs the user's attention. */
export function sessionStatus(session: Session, t: Translate) {
  if (session.state === "running") return t("Running");
  if (session.state === "waiting") return t("Awaiting input");
  if (session.state !== "idle") return t("Status unknown");
  switch (session.liveFacts?.outcome) {
    case "completed":
      return t("Completed");
    case "interrupted":
      return t("Interrupted");
    case "failed":
      return t("Failed");
    default:
      return t("Idle");
  }
}
