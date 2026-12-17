import type { Alarm } from "./task-reminders.ts";
import type { Session, SessionsResponse } from "@agent-hud/protocol";
import { sessionKey, type SessionPin } from "./session-pins.ts";
import type { Receipt } from "./reply-history.ts";
import { sessionActivityTime } from "./session-project-groups.ts";

export const lanes = [
  "waiting",
  "due",
  "review",
  "running",
  "later",
  "saved",
  "seen",
] as const;
export type Lane = (typeof lanes)[number];

// Query results can settle out of order. Always give the newest index
// revision the last word and route each conversation to only one section.
export function buildDispatch(
  pages: readonly (SessionsResponse | undefined)[],
  pins: readonly SessionPin[],
  drafts: readonly SessionPin[],
  receipts: readonly Receipt[],
  alarms: readonly Alarm[] = [],
) {
  const ordered = [...pages]
    .filter((p): p is SessionsResponse => !!p)
    .sort((a, b) => a.revision - b.revision);
  const unique = new Map<string, Session>();
  for (const page of ordered)
    for (const row of page.items) unique.set(sessionKey(row), row);
  const saved = new Set([...pins, ...drafts].map(sessionKey));
  const timers = new Map(alarms.map((a) => [sessionKey(a), a]));
  const history = new Map(receipts.map((r) => [sessionKey(r), r]));
  const groups: Record<Lane, Session[]> = {
    waiting: [],
    due: [],
    later: [],
    review: [],
    running: [],
    saved: [],
    seen: [],
  };
  for (const [key, row] of unique) {
    const receipt = history.get(key);
    const timer = timers.get(key);
    if (row.state === "waiting") groups.waiting.push(row);
    else if (
      timer?.fired &&
      (!timer.progress || row.state === "running") &&
      (!receipt || receipt.at <= timer.created)
    )
      groups.due.push(row);
    else if (row.state === "running") groups.running.push(row);
    else if (timer && !timer.fired && (!receipt || receipt.at <= timer.created))
      groups.later.push(row);
    else if (receipt && !receipt.seen) groups.review.push(row);
    else if (saved.has(key)) groups.saved.push(row);
    else if (receipt) groups.seen.push(row);
  }
  const rank = new Map([...drafts, ...pins].map((p, i) => [sessionKey(p), i]));
  function byTime(a: Session, b: Session) {
    return (
      sessionActivityTime(b) - sessionActivityTime(a) ||
      sessionKey(a).localeCompare(sessionKey(b))
    );
  }
  const byReply = (a: Session, b: Session) =>
    history.get(sessionKey(b))!.at - history.get(sessionKey(a))!.at ||
    byTime(a, b);
  for (const items of [groups.due, groups.later])
    items.sort(
      (a, b) => timers.get(sessionKey(a))!.due - timers.get(sessionKey(b))!.due,
    );
  groups.waiting.sort(byTime);
  groups.running.sort(byTime);
  groups.review.sort(byReply);
  groups.seen.sort(byReply);
  groups.saved.sort(
    (a, b) => rank.get(sessionKey(a))! - rank.get(sessionKey(b))!,
  );
  const rows = lanes.flatMap((l) => groups[l]);
  return { groups, rows, history, timers };
}
export type Dispatch = ReturnType<typeof buildDispatch>;
export function nextTask(board: Dispatch, selected?: SessionPin | null) {
  const { waiting, review, running, saved } = board.groups;
  const priority = [...waiting, ...board.groups.due, ...review];
  const choices = priority.length ? priority : [...running, ...saved];
  const i = selected
    ? choices.findIndex((row) => sessionKey(row) === sessionKey(selected))
    : -1;
  if (i >= 0 && choices.length === 1) return;
  return choices[(i + 1) % choices.length];
}
