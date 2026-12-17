import type { Approval } from "@agent-hud/protocol";

/** Requests that open the Windows workbench while the owner is waiting. */
export const isWorkbenchRequest = (request?: Approval) =>
  (request?.source === "codex" && request.kind === "question") ||
  (request?.source === "deepseek" &&
    (request.kind === "question" || request.kind === "permission"));
