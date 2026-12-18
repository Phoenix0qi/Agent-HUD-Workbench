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
  const [mode, setMode] = useState<"background" | "open" | null>(null);
  const probe = services?.chat?.verifyQuestion;
  const open = canLocate && probe ? services?.openSession : undefined;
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

  async function verify(openFirst = false) {
    if (!canLocate || waiting.current || (openFirst && !open)) return false;
    const check = questionCheck(
      request,
      openFirst ? 7000 : probe ? 2200 : 12000,
      probe,
      openFirst ? open : undefined,
    );
    waiting.current = check;
    setMode(openFirst ? "open" : "background");
    try {
      const result = await check.result;
      if (result === "cancelled" || waiting.current !== check) return false;
      if (result === "openFailed")
        throw new Error(t("Couldn't return to session. Try again."));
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
        setMode(null);
      }
    }
  }
  return {
    canLocate,
    checking: mode !== null,
    opening: mode === "open",
    canOpen: !!open,
    verify,
    cancel: () => waiting.current?.cancel(),
  };
}
