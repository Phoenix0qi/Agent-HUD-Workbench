import { useT } from "@agent-hud/ui/format-context";
import { CardButton } from "./CardButton";

export function QuestionStatus({
  checking,
  cancelCheck,
  primary,
  secondary,
  edge,
  show,
  grouped,
  canLocate,
  submitsViaWindow,
}: {
  checking: boolean;
  cancelCheck?: () => void;
  primary: string;
  secondary: string;
  edge: string;
  show: boolean;
  grouped: boolean;
  canLocate: boolean;
  submitsViaWindow: boolean;
}) {
  const t = useT();
  return (
    <>
      {checking && (
        <div
          className="hud-check-question"
          role="status"
          style={{ color: secondary }}
        >
          <span>
            {t(
              "Checking the original question in the background. Nothing has been sent yet.",
            )}
          </span>
          <CardButton
            data-cancel-check=""
            onClick={cancelCheck}
            edge={edge}
            color={primary}
          >
            {t("Cancel")}
          </CardButton>
        </div>
      )}
      {!checking && show && (
        <div className="hud-answer-hint" style={{ color: secondary }}>
          {grouped
            ? t("You can move between questions. Send all answers together.")
            : canLocate
              ? t(
                  "Checks the question and options in the background before sending.",
                )
              : submitsViaWindow
                ? t("Send from the HUD without switching to Codex.")
                : t("You can also reply in this Codex chat.")}
        </div>
      )}
    </>
  );
}
