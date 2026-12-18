import { useT } from "@agent-hud/ui/format-context";
import { useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { Approval, RequestDecision } from "@agent-hud/protocol";
import { PermissionPlanCard } from "./permissions/PermissionPlanCard";
import { PermissionQuestionCard } from "./permissions/PermissionQuestionCard";
import { PermissionToolCard } from "./permissions/PermissionToolCard";
import { useGround } from "./ground";
import { alertText, permissionColors } from "./tokens";
import { cardColumn } from "./card-column";
import { CardButton } from "./permissions/CardButton";
import { useQuestionCheck } from "./permissions/useQuestionCheck";
import { useQuestionDraft } from "./permissions/useQuestionDraft";
import { questionAnswerMode } from "./permissions/question-drafts";
import { holdWhileAnswering } from "./panel/workbench-layout";

export interface RequestActionsProps {
  request: Approval;
  onDecision?: (decision: RequestDecision) => void | Promise<void>;
  onReturnToWindow?: () => Promise<boolean>;
  /** Settings, on a page such as "agents/claude". */
  onOpenSettings?: (page: string) => void;
  light?: boolean;
}

/**
 * Mirrors PermissionAlertViews.swift, PermissionPlanViews.swift, and PermissionQuestionViews.swift.
 * Preserves native capabilities and exact answer keys.
 */
export function RequestActions({
  request,
  onDecision,
  onReturnToWindow,
  onOpenSettings,
  light = false,
}: RequestActionsProps) {
  const t = useT();
  const [pending, setPending] = useState<"answer" | "return" | null>(null);
  const busy = useRef(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const draft = useQuestionDraft(request);
  const isQuestion = request.kind === "question";
  const hasForm = isQuestion && questionAnswerMode(request) !== "client";
  const setError = hasForm ? draft.setError : setLocalError;
  const ground = useGround(light);
  const check = useQuestionCheck(request);
  const returnColors =
    request.source === "codex" &&
    request.answersQuestion === false &&
    !check.canLocate
      ? permissionColors(ground)
      : null;
  const errorColor = ground.seeThrough
    ? alertText("warning", ground)
    : "#e9a16d";

  const run = async (
    kind: "answer" | "return",
    action: () => Promise<void>,
  ) => {
    if (busy.current) return;
    busy.current = true;
    setPending(kind);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      busy.current = false;
      setPending(null);
    }
  };

  const answer = async (
    decision: RequestDecision,
    delivered?: () => void,
    openFirst = false,
  ) => {
    if (!onDecision) return;
    await run("answer", async () => {
      const release =
        decision.kind === "answer" ? holdWhileAnswering() : undefined;
      try {
        if (
          decision.kind === "answer" &&
          (request.answersQuestion === false || openFirst) &&
          !(await check.verify(openFirst))
        )
          return;
        await onDecision(decision);
        delivered?.();
      } finally {
        release?.();
      }
    });
  };
  const disabled = !onDecision || pending !== null;
  const isPlan = request.kind === "plan";

  return (
    <div
      className="hud-request-actions"
      data-request-id={request.id}
      style={{ ...cardColumn(9), fontSize: 12 }}
    >
      {isQuestion ? (
        <PermissionQuestionCard
          request={request}
          draft={draft}
          disabled={disabled}
          pending={pending === "answer"}
          canLocate={check.canLocate}
          canOpen={check.canOpen}
          opening={check.opening}
          checking={check.checking}
          cancelCheck={check.cancel}
          light={light}
          answer={answer}
          openSettings={onOpenSettings}
          returnButton={
            onReturnToWindow && (
              <CardButton
                data-return-to-window=""
                disabled={pending !== null}
                onClick={() =>
                  void run("return", async () => {
                    if (!(await onReturnToWindow())) {
                      throw new Error(
                        t("Couldn't return to session. Try again."),
                      );
                    }
                  })
                }
                fill={returnColors?.allowFill}
                edge={
                  returnColors
                    ? undefined
                    : light
                      ? "rgba(0,0,0,0.18)"
                      : "rgba(255,255,255,0.18)"
                }
                color={
                  returnColors?.onAllow ??
                  (light ? "rgba(0,0,0,0.62)" : "rgba(255,255,255,0.65)")
                }
              >
                <ArrowUpRight size={10} strokeWidth={2.4} />
                {t("Return to original window")}
              </CardButton>
            )
          }
        />
      ) : isPlan ? (
        <PermissionPlanCard
          request={request}
          disabled={disabled}
          light={light}
          answer={answer}
        />
      ) : (
        <PermissionToolCard
          request={request}
          disabled={disabled}
          pending={pending === "answer"}
          light={light}
          answer={answer}
        />
      )}
      {!onDecision && (
        <p style={{ margin: 0, fontSize: 11, opacity: 0.6 }}>
          {t("Approval delivery is not connected.")}
        </p>
      )}
      {localError && (
        <p
          role="alert"
          style={{
            margin: 0,
            color: errorColor,
            fontSize: 11,
            lineHeight: 1.4,
          }}
        >
          {localError}
        </p>
      )}
    </div>
  );
}
export default RequestActions;
