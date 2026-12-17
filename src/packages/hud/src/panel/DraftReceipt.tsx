import { useState } from "react";
import type { InspectSendResult } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import {
  helperBlocked,
  receiptText,
  clearDeliveryNotice,
} from "./inline-session-state";

export function DraftReceipt({
  draftKey,
  result,
  text,
}: {
  draftKey: string;
  result: InspectSendResult;
  text: string;
}) {
  const t = useT();
  const [copied, setCopied] = useState<string>();
  const blocked = result.state === "refused" && helperBlocked(result.reason);
  return (
    <div
      className="inline-chat-status"
      role="status"
      title={blocked ? (result.reason ?? undefined) : undefined}
    >
      {blocked
        ? t(
            "The helper did not start. Your text is still here. Try again in a few seconds.",
          )
        : [receiptText(result.state, t), result.reason]
            .filter(Boolean)
            .join(" ")}
      {result.state === "uncertain" && (
        <button type="button" onClick={() => clearDeliveryNotice(draftKey)}>
          {t("I checked the conversation")}
        </button>
      )}
      {text && (
        <button
          type="button"
          onClick={async (e) => {
            const input = e.currentTarget
              .closest("form")
              ?.querySelector("textarea");
            try {
              await navigator.clipboard.writeText(text);
              setCopied(text);
            } catch {
              input?.focus();
              input?.select();
            }
          }}
        >
          {copied === text ? t("Copied") : t("Copy")}
        </button>
      )}
    </div>
  );
}

export function sendLabel(
  sending: boolean,
  result: InspectSendResult | null | undefined,
  isNew: boolean,
  t: ReturnType<typeof useT>,
) {
  if (sending) return t("Sending…");
  if (result?.state === "refused" && helperBlocked(result.reason))
    return t("Retry");
  return isNew ? t("Create session") : t("Send");
}
