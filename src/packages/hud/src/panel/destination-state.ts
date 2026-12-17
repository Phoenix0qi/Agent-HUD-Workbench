import type { SessionChatServices } from "../PanelContext";

export type Destinations = Awaited<ReturnType<SessionChatServices["targets"]>>;

export const busyRead = (error: string) => error.includes("Agent HUD is busy");

// A read timeout is not a negative recipient check. The native sender must
// verify this exact session again even when the first poll has timed out.
export function replyDestination(
  targets: Destinations | undefined,
  error: string,
  client: string,
  id: string,
) {
  const row = targets?.sessions.find((s) => s.id === id && s.client === client);
  const eligible =
    !targets?.demo &&
    Boolean(client && id) &&
    (row
      ? row.reachable !== false && (!error || busyRead(error))
      : !targets && busyRead(error));
  return { row, eligible };
}

// A partial index still has current provider settings. Retain previously
// verified folders only for providers it continues to offer. Submission
// checks the actual project again and never substitutes another folder.
export function mergeDestinations(
  previous: Destinations | undefined,
  next: Destinations,
): Destinations {
  if (!next.catalogPending || !previous || previous.demo || next.demo)
    return next;
  return {
    ...next,
    starts: next.starts.map((offer) => {
      const known = previous.starts.find((s) => s.client === offer.client);
      return known
        ? {
            ...offer,
            folders: [...new Set([...known.folders, ...offer.folders])],
          }
        : offer;
    }),
  };
}
