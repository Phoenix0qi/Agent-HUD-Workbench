import { useTaskClock } from "./alerts/useTaskClock";
import { reminderLabel } from "./panel/task-reminders";
import { clearedCards } from "./panel/client-reads";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Approval, IslandEvent, Snapshot } from "@agent-hud/protocol";
import type { Translate } from "@agent-hud/ui/format";
import { usePanelServices } from "./PanelContext";
import { agentVendorName, clientID, vendorKey } from "./model";
import type { EndSide } from "./ends/end-geometry";
import {
  isWorkbenchReply,
  PARK_AFTER_MS,
  WORKBENCH_REPLY_MS,
  type ParkedCard,
} from "./ends/end-queue";
import { CLAIM_GRACE_MS } from "./ends/ends-link";
import { useParkedEnds } from "./ends/useParkedEnds";
import { isWorkbenchRequest } from "./alerts/workbench-request";
import {
  promoteOldestWaiting,
  reconcileIslandCards,
  type IslandQueue,
} from "./alerts/island-queue";
export type { IslandCard } from "./alerts/island-queue";

export {
  PermissionClosedRow,
  PermissionRowHead,
  WaitingHeader,
} from "./alerts/PendingEventRows";

export function useIslandNews(
  snapshot: Snapshot,
  held: boolean,
  requests: Approval[],
  shown: string[],
  silenced = false,
  underPointer = true,
  inUsagePanel = false,
  ends?: {
    /** The end whose panel is open. */
    hovered: EndSide | null;
    /** A card leaves its place beside a mark for its end. */
    onPark?: (card: ParkedCard, source: string) => void;
    /** How often the tail lets its oldest message go; 0, never. */
    fadeMs?: number;
    showWorkbenchRequests?: boolean;
  },
) {
  const services = usePanelServices(),
    seen = useRef<Set<string> | null>(null),
    seenRequests = useRef<Set<string> | null>(null);
  const [{ cards: queue, toPark }, setQueue] = useState<IslandQueue>({
    cards: [],
    toPark: [],
  });
  const manualSelection = useRef<string | null>(null);
  const [readingReply, setReadingReply] = useState<string | null>(null);
  const cleared = useMemo(
    () => clearedCards(snapshot.sessions),
    [snapshot.sessions],
  );
  const parked = useParkedEnds({
    cleared,
    requests,
    hovered: ends?.hovered ?? null,
    link: services?.ends,
    fadeMs: ends?.fadeMs,
  });
  useEffect(() => {
    if (!toPark.length) return;
    for (const card of toPark) parked.park(card);
    setQueue((state) => ({
      ...state,
      toPark: state.toPark.filter((card) => !toPark.includes(card)),
    }));
  }, [toPark, parked.park]);
  useEffect(() => {
    setQueue((state) => {
      const cards = state.cards.filter(
        (c) =>
          c.type === "request" || c.id === readingReply || !cleared(c.event),
      );
      const keep = state.toPark.filter((c) => !cleared(c.event));
      return cards.length === state.cards.length &&
        keep.length === state.toPark.length
        ? state
        : { cards: promoteOldestWaiting(cards), toPark: keep };
    });
  }, [cleared, readingReply]);
  const latestRequests = useRef(requests);
  latestRequests.current = requests;
  const items = snapshot.islandEvents?.items ?? [];
  const requestIDs = requests.map((request) => request.id).join("\0");
  useEffect(() => {
    const fresh =
      seen.current === null
        ? []
        : items.filter((event) => !seen.current!.has(event.id));
    if (seen.current === null) seen.current = new Set();
    for (const event of items) seen.current.add(event.id);
    if (seen.current.size > 128)
      seen.current = new Set(items.map((event) => event.id));
    // The workbench also surfaces a supported request still pending at startup.
    const startup = seenRequests.current === null;
    const freshRequests = startup
      ? requests
      : requests.filter((request) => !seenRequests.current!.has(request.id));
    const coming = startup
      ? freshRequests.filter(
          (r) => ends?.showWorkbenchRequests && isWorkbenchRequest(r),
        )
      : freshRequests;
    if (startup)
      for (const request of freshRequests)
        if (!coming.includes(request))
          parked.park({ type: "request", id: request.id });
    if (seenRequests.current === null) seenRequests.current = new Set();
    const activeRequestIds = new Set(requests.map((request) => request.id));
    for (const id of [...seenRequests.current]) {
      if (!activeRequestIds.has(id)) seenRequests.current.delete(id);
    }
    for (const request of requests) seenRequests.current.add(request.id);
    // A completion reminds while its client's live status and reminders are on.
    const remindsOf = (source: string, sessionId?: string) => {
      const prefs = services?.sources?.[clientID(snapshot, source, sessionId)];
      return (
        snapshot.settings.liveStatus !== false &&
        prefs?.live !== false &&
        prefs?.reminders !== false
      );
    };
    const eligible = silenced
      ? []
      : fresh.filter(
          (event) =>
            !cleared(event) &&
            event.islandAlert !== false &&
            shown.includes(vendorKey(event.source)) &&
            (event.kind !== "completion" ||
              remindsOf(event.source, event.sessionId)),
        );
    const visible = underPointer ? eligible : [];
    // The pointer's screen shows the new cards and parks them, on every
    // screen. Should no screen with a HUD have the pointer, each parks them
    // itself once none has claimed them.
    if (underPointer) parked.claim([...visible, ...coming].map((c) => c.id));
    else if (eligible.length || coming.length) {
      const cards: ParkedCard[] = [
        ...coming.map((r) => ({ type: "request" as const, id: r.id })),
        ...eligible.map((e) => ({
          type: "news" as const,
          id: e.id,
          at: e.at,
          event: e,
        })),
      ];
      setTimeout(() => {
        for (const card of cards)
          if (!parked.claimed(card.id)) parked.park(card);
      }, CLAIM_GRACE_MS);
    }
    const current = queue[0];
    const holdingNews =
      current?.type === "news" &&
      (current.event.kind === "completion"
        ? readingReply === current.id
        : held);
    const heldId = holdingNews ? current.id : manualSelection.current;
    setQueue((previous) =>
      reconcileIslandCards(
        previous,
        requests,
        underPointer ? coming : [],
        visible,
        {
          inUsagePanel,
          workbench: ends?.showWorkbenchRequests,
          silenced,
          heldId,
        },
      ),
    );
  }, [snapshot.islandEvents?.revision, requestIDs, silenced, underPointer]);
  useTaskClock(
    snapshot,
    Boolean(ends?.showWorkbenchRequests && !silenced && underPointer),
    shown,
    (events) => {
      parked.claim(events.map((e) => e.id));
      // A reminder must not replace an unanswered question or an active reply.
      setQueue((previous) => ({
        ...previous,
        cards: [
          ...previous.cards,
          ...events.map((event) => ({
            type: "news" as const,
            id: event.id,
            at: event.at,
            event,
          })),
        ],
      }));
    },
  );
  const current = queue[0];
  useEffect(() => {
    if (manualSelection.current !== current?.id) manualSelection.current = null;
    setReadingReply((id) => (id === current?.id ? id : null));
  }, [current?.id]);
  const latestCurrent = useRef(current);
  latestCurrent.current = current;
  const dismiss = () => {
    const id = latestCurrent.current?.id;
    setQueue((state) =>
      state.cards[0]?.id === id
        ? { ...state, cards: promoteOldestWaiting(state.cards.slice(1)) }
        : state,
    );
  };
  /** The card `id` leaves its mark for its end now, if it is still on show. */
  const park = (id: string) => {
    const card = latestCurrent.current;
    if (card?.id !== id) return;
    const parkedCard: ParkedCard =
      card.type === "request"
        ? { type: "request", id: card.id }
        : { ...card, type: "news" };
    const source =
      card.type === "news"
        ? card.event.source
        : latestRequests.current.find((r) => r.id === card.id)?.source;
    ends?.onPark?.(parkedCard, source ?? "");
    parked.park(parkedCard);
    dismiss();
  };
  // A card has its moment beside its agent's mark, then parks at its end.
  const reply =
    current?.type === "news" &&
    isWorkbenchReply(ends?.showWorkbenchRequests, current.event);
  // A conversation selected in the companion column holds its own editor.
  // It must not hold an unattended reply and block the next conversation.
  const holdCard = reply ? readingReply === current.id : held;
  useEffect(() => {
    if (!current || holdCard) return;
    const currentRequest =
      current.type === "request" &&
      isWorkbenchRequest(
        latestRequests.current.find((r) => r.id === current.id),
      );
    const delay =
      ends?.showWorkbenchRequests && currentRequest
        ? 15_000
        : reply
          ? WORKBENCH_REPLY_MS
          : PARK_AFTER_MS[current.type];
    const timer = setTimeout(() => park(current.id), delay);
    return () => clearTimeout(timer);
  }, [current?.id, holdCard, reply, ends?.showWorkbenchRequests]);
  const select = (id: string) => {
    if (parked.view) return parked.pick(id);
    manualSelection.current = id;
    setQueue((previous) => {
      const at = previous.cards.findIndex((card) => card.id === id);
      if (at <= 0) return previous;
      const cards = [...previous.cards];
      [cards[0], cards[at]] = [cards[at], cards[0]];
      return { ...previous, cards };
    });
  };
  // The card on show beside a mark, whatever an end shows.
  const fresh = {
    event: current?.type === "news" ? current.event : undefined,
    request:
      current?.type === "request"
        ? requests.find((request) => request.id === current.id)
        : undefined,
  };
  const message = parked.message;
  return {
    event: parked.view ? message?.event : fresh.event,
    inUsagePanel:
      !parked.view && current?.type === "news"
        ? Boolean(current.inUsagePanel)
        : false,
    request: parked.view ? parked.request : fresh.request,
    fresh,
    setReadingReply: reply ? setReadingReply : undefined,
    queue,
    select,
    park,
    dismiss:
      parked.view === "tail"
        ? () => message && parked.drop(message.id)
        : dismiss,
    ends: parked,
  };
}

export const newsTitle = (event: IslandEvent, t: Translate) =>
  event.kind === "completion"
    ? reminderLabel(event, t)
    : event.kind === "quota-reset"
      ? t("Quota reset")
      : event.kind === "reset-credits"
        ? t("Usage resets added")
        : event.kind === "sign-in-needed"
          ? t("Sign in again")
          : event.kind === "hooks-review-needed"
            ? t("Allow its hooks")
            : t("Running low");

export const compactDuration = (seconds: number) => {
  const total = Math.max(0, Math.round(seconds)),
    h = Math.floor(total / 3600),
    m = Math.floor((total % 3600) / 60);
  return h > 0 ? `${h}h${String(m).padStart(2, "0")}m` : `${m}m`;
};

export function clientDisplayName(source: string): string {
  const normalized = source.trim().toLowerCase();
  if (normalized === "codex" || normalized === "codex-cli") return "Codex";
  return agentVendorName(source);
}
