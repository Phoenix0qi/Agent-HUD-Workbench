import type { Approval, IslandEvent } from "@agent-hud/protocol";
import { isWorkbenchRequest } from "./workbench-request.ts";

type NewsCard = {
  type: "news";
  id: string;
  at: string;
  event: IslandEvent;
  inUsagePanel?: boolean;
};
export type IslandCard = { type: "request"; id: string; at: string } | NewsCard;
export type IslandQueue = { cards: IslandCard[]; toPark: NewsCard[] };

/** A dismissed card gives way to the oldest waiting request, then news. */
export function promoteOldestWaiting(pending: IslandCard[]): IslandCard[] {
  if (pending.length < 2) return pending;
  const best = pending.reduce((at, card, index) => {
    const prior = pending[at];
    return card.type === "request" &&
      (prior.type !== "request" || Date.parse(card.at) < Date.parse(prior.at))
      ? index
      : at;
  }, 0);
  return [pending[best], ...pending.filter((_, index) => index !== best)];
}

/** Presentation only. A displaced card goes to the shared message history
 * after React commits the transition, so a retried render sends nothing. */
export function reconcileIslandCards(
  previous: IslandQueue,
  requests: Approval[],
  newRequests: Approval[],
  events: IslandEvent[],
  options: {
    workbench?: boolean;
    inUsagePanel?: boolean;
    silenced?: boolean;
    heldId?: string | null;
  },
): IslandQueue {
  const front = previous.cards[0];
  let cards = previous.cards.filter((card) =>
    card.type === "request"
      ? requests.some((request) => request.id === card.id)
      : !options.silenced,
  );
  if (front?.type === "request" && !cards.includes(front))
    cards = promoteOldestWaiting(cards);
  const known = new Set([...cards, ...previous.toPark].map((card) => card.id));
  for (const request of newRequests) {
    if (known.has(request.id)) continue;
    cards.push({ type: "request", id: request.id, at: request.createdAt });
    known.add(request.id);
  }
  let toPark = previous.toPark;
  if (
    options.workbench &&
    cards[0]?.type === "news" &&
    newRequests.some(isWorkbenchRequest)
  ) {
    cards = promoteOldestWaiting(cards);
    if (
      front?.type === "news" &&
      front !== cards[0] &&
      front.id !== options.heldId &&
      cards.includes(front)
    ) {
      toPark = [...toPark, front];
      cards = cards.filter((card) => card !== front);
    }
  }

  const incoming: NewsCard[] = [];
  for (const event of events) {
    if (
      known.has(event.id) ||
      (cards[0]?.type === "request" && event.kind !== "completion")
    )
      continue;
    known.add(event.id);
    const card: NewsCard = {
      type: "news",
      id: event.id,
      at: event.at,
      event,
      inUsagePanel: event.kind !== "completion" && options.inUsagePanel,
    };
    if (options.workbench && event.kind === "completion") incoming.push(card);
    else cards.push(card);
  }

  if (incoming.length) {
    const first = cards[0];
    const keep =
      first && (first.type === "request" || first.id === options.heldId);
    const waiting = keep ? cards.slice(1) : cards;
    const replies = [...incoming.reverse(), ...waiting.filter(isReply)];
    // Stable ties favor the last event delivered in this batch, then older
    // batches. A late read of an older transcript cannot displace a newer reply.
    replies.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const displaced =
      !keep && first === front && first?.type === "news" && first !== replies[0]
        ? first
        : null;
    if (displaced) toPark = [...toPark, displaced];
    cards = [
      ...(keep && first ? [first] : []),
      ...replies.filter((card) => card !== displaced),
      ...waiting.filter((card) => !isReply(card) && card !== displaced),
    ];
  }
  let news = 0;
  return {
    cards: cards.filter((card) => card.type === "request" || ++news <= 32),
    toPark,
  };
}

function isReply(
  card: IslandCard,
): card is NewsCard & { event: { kind: "completion" } } {
  return card.type === "news" && card.event.kind === "completion";
}
