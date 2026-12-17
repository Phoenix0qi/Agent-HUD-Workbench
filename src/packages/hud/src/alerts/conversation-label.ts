import type { Approval, IslandEvent } from "@agent-hud/protocol";
import {
  projectName,
  sessionProjectLabel,
  type SessionLocation,
} from "../project-path.ts";

/** The question itself distinguishes simultaneous requests from identically
 * named chats. Put the distinct words first where a narrow strip ellipsizes. */
export function questionLabel(
  request: Approval,
  compact: boolean,
): string | null {
  const title = request.sessionTitle?.trim();
  const question =
    request.questions?.[0]?.question || request.summary || request.title;
  const lead = question
    ?.trim()
    .match(/^.+?(?:[。！？!?]|\.(?=\s|$)|(?=[\r\n]|$))/u)?.[0]
    ?.trim();
  if (compact && request.sharedSessionTitle && lead && title && lead !== title)
    return `${lead} · ${title}`;
  return title || lead || null;
}

export function questionProject(
  request: Approval,
  session?: SessionLocation,
  unassigned = "",
): string | null {
  return sessionProjectLabel(
    {
      ...session,
      cwd: session?.cwd ?? request.sessionCwd ?? request.cwd,
    },
    unassigned,
  );
}

export function completionLabel(event: IslandEvent, client: string): string {
  return event.title?.trim() || projectName(event.cwd) || client;
}
