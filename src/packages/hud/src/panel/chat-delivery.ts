import type { InspectSendResult } from "@agent-hud/protocol";
import type { Translate } from "@agent-hud/ui/format";

export function deliverySummary(
  result: InspectSendResult | null,
  t: Translate,
) {
  if (result?.state === "taken" && result.steered)
    return t("Added to the current turn.");
  return result && ["queued", "taken", "started"].includes(result.state)
    ? [receiptText(result.state, t), result.reason].filter(Boolean).join(" ")
    : "";
}
export function receiptText(state: InspectSendResult["state"], t: Translate) {
  switch (state) {
    case "queued":
      return t("Message queued.");
    case "taken":
      return t("Message received by the session.");
    case "started":
      return t("Session started.");
    case "uncertain":
      return t(
        "Delivery unconfirmed. Check the conversation before sending again.",
      );
    case "refused":
      return t("Message could not be sent.");
    case "expired":
      return t("Delivery expired.");
  }
}
