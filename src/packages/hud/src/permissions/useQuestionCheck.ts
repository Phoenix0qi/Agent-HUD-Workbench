import { useLayoutEffect, useRef, useState } from "react";
import type { Approval } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { usePanelServices } from "../PanelContext";
import {
  canLocateQuestion,
  questionCheck,
  sameQuestion,
} from "./locate-question";

export function useQuestionCheck(request: Approval) {
  const t = useT();
  const services = usePanelServices();
  const canLocate = !!(
    services?.chat &&
    !services.pictureProjectKey &&
    canLocateQuestion(request)
  );
  const [checking, setChecking] = useState(false);
  const latest = useRef<Approval | null>(null);
  const waiting = useRef<ReturnType<typeof questionCheck> | null>(null);
  useLayoutEffect(() => {
    latest.current = request;
    waiting.current?.update(request);
  });
  useLayoutEffect(
    () => () => {
      latest.current = null;
      waiting.current?.cancel();
      waiting.current = null;
    },
    [],
  );

  async function verify() {
    if (!canLocate || waiting.current) return false;
    const probe = services?.chat?.verifyQuestion;
    const check = questionCheck(request, probe ? 2200 : 12000, probe);
    waiting.current = check;
    setChecking(true);
    try {
      const result = await check.result;
      if (result === "cancelled" || waiting.current !== check) return false;
      if (typeof result === "object" && result.error)
        throw new Error(result.error);
      if (result === "timeout" || typeof result === "object")
        throw new Error(
          t(
            "Couldn’t verify the question in the background. Nothing sent. Your draft is saved. Retry here.",
          ),
        );
      if (
        (result !== "ready" && result !== "verified") ||
        !latest.current ||
        !sameQuestion(request, latest.current) ||
        (latest.current.answersQuestion !== true &&
          !(result === "verified" && canLocateQuestion(latest.current)))
      )
        throw new Error(t("The original question changed. Nothing was sent."));
      return true;
    } finally {
      if (waiting.current === check) {
        waiting.current = null;
        setChecking(false);
      }
    }
  }
  return {
    canLocate,
    checking,
    verify,
    cancel: () => waiting.current?.cancel(),
  };
}
