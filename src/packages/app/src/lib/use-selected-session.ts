import { useLayoutEffect, useRef } from "react";
import type { Session } from "@agent-hud/protocol";
import { useSessions } from "./use-sessions";

/** A move can take the current chat out of the chosen project, and cold
 * sessions need not be in the snapshot. Fetch only that ID's metadata,
 * never widen the list filter or re-decode its transcript for a move. */
export function useSelectedSession(
  selected: { id: string; source?: string } | null | undefined,
  known: readonly Session[],
  revision: number,
  active: boolean,
  action: Parameters<typeof useSessions>[3],
) {
  const id = selected?.id;
  const source = selected?.source;
  const matches = (row: Session) =>
    row.id === id && (!source || row.source === source);
  const observed = selected ? known.find(matches) : undefined;
  const lookup = useSessions(
    {
      scope: "all",
      rootsOnly: false,
      source,
      pinnedSessions: id && source ? [{ source, id }] : [],
    },
    revision,
    active && !!id && !!source && !observed,
    action,
    "watch",
  );
  const previous = useRef<Session | undefined>(undefined);
  const found = source && id ? lookup.page?.items.find(matches) : undefined;
  const prior = previous.current;
  const recent = lookup.page && lookup.page.revision >= revision;
  const fallback = source && prior && matches(prior) ? prior : found;
  const row = selected
    ? (observed ?? (recent && found ? found : fallback))
    : undefined;
  useLayoutEffect(() => {
    previous.current = row;
  }, [row]);
  return row;
}
