import { useSyncExternalStore } from "react";
import type { IslandEvent, Session } from "@agent-hud/protocol";
import type { Translate } from "@agent-hud/ui/format";
import { sessionKey, type SessionPin } from "./session-pins.ts";

export const quietChoices = [10, 30, 60, 0] as const;
export type Quiet = (typeof quietChoices)[number];
const minute = 60_000;
const prefix = "agenthud.workbench.alarm.";
const preference = prefix + "quiet";
const retention = 24 * 60 * minute;

export type Alarm = SessionPin & {
  due: number;
  created: number;
  fired: boolean;
  // Only for automatic inactivity alerts. Keep an acknowledgement until
  // progress resumes so that each quiet period produces at most one alert.
  progress?: string;
  acknowledged?: boolean;
};
export function progress(row: Session) {
  const latest = Math.max(
    ...[
      row.updatedAt,
      row.lastMessageAt,
      row.liveFacts?.lastEventAt,
      row.liveFacts?.activity?.toolAt,
      row.liveFacts?.turnStartedAt,
    ].map((v) => Date.parse(v ?? "") || 0),
  );
  return {
    latest,
    fingerprint: [latest, row.tokens, row.turnCount ?? 0].join("/"),
  };
}
function decode(key: string, value: string | null): Alarm | undefined {
  if (!value || key === preference || !key.startsWith(prefix)) return;
  try {
    const [source, id] = JSON.parse(key.slice(prefix.length));
    if (
      typeof source !== "string" ||
      !source.trim() ||
      typeof id !== "string" ||
      !id.trim() ||
      prefix + sessionKey({ source, id }) !== key
    )
      return;
    const [created, due, fired, progress, ack] = JSON.parse(value);
    if (
      !Number.isSafeInteger(created) ||
      !Number.isSafeInteger(due) ||
      created <= 0 ||
      due < created ||
      due > created + retention ||
      (progress != null && !/^\d+\/\d+\/\d+$/.test(progress))
    )
      return;
    return {
      source,
      id,
      created,
      due,
      fired: fired === true,
      progress: progress ?? undefined,
      acknowledged: ack === true,
    };
  } catch {
    return;
  }
}
export function createReminders(
  storage?: Storage,
  clock: () => number = Date.now,
) {
  const listeners = new Set<() => void>();
  let quiet: Quiet = 30;
  const map = new Map<string, Alarm>();
  let snapshot = { quiet: quiet as Quiet, alarms: [] as Alarm[] };
  function publish() {
    snapshot = {
      quiet,
      alarms: [...map.values()]
        .filter((a) => !a.acknowledged)
        .sort((a, b) => a.due - b.due),
    };
    listeners.forEach((fn) => fn());
  }
  function sync(key: string | null = null) {
    if (!storage || (key !== null && !key.startsWith(prefix))) return;
    try {
      if (key === null || key === preference) {
        const pref = storage.getItem(preference);
        quiet = quietChoices.find((v) => String(v) === pref) ?? 30;
      }
      if (key === null) {
        map.clear();
        for (let i = 0; i < storage.length; i++) {
          const k = storage.key(i);
          if (k?.startsWith(prefix)) {
            const a = decode(k, storage.getItem(k));
            if (a) map.set(k, a);
          }
        }
      } else if (key !== preference) {
        const a = decode(key, storage.getItem(key));
        if (a) map.set(key, a);
        else map.delete(key);
      }
      publish();
    } catch {
      /* Keep this window's copy. */
    }
  }
  const volatile = new Set<string>();
  // Windows on two screens can both wake before the storage event arrives.
  // Recheck the stored token under the delivery lock before changing it.
  function changedElsewhere(k: string, expected?: Alarm) {
    if (!storage || volatile.has(k)) return false;
    try {
      const actual = decode(k, storage.getItem(k));
      if (
        actual?.created === expected?.created &&
        actual?.due === expected?.due &&
        actual?.fired === expected?.fired &&
        !!actual?.acknowledged === !!expected?.acknowledged
      )
        return false;
      sync(k);
      return true;
    } catch {
      return false;
    }
  }
  function write(row: SessionPin, alarm?: Alarm) {
    const k = prefix + sessionKey(row);
    if (alarm) map.set(k, alarm);
    else map.delete(k);
    try {
      if (alarm)
        storage?.setItem(
          k,
          JSON.stringify([
            alarm.created,
            alarm.due,
            alarm.fired,
            alarm.progress,
            alarm.acknowledged,
          ]),
        );
      else storage?.removeItem(k);
      volatile.delete(k);
    } catch {
      volatile.add(k);
      /* A blocked store still allows a timer in the current window. */
    }
  }
  function schedule({ source, id }: SessionPin, minutes: 10 | 30) {
    const created = clock();
    if (!source.trim() || !id.trim()) return;
    write(
      { source, id },
      { source, id, created, due: created + minutes * minute, fired: false },
    );
    publish();
  }
  function clear(a: Alarm) {
    if (
      map.get(prefix + sessionKey(a)) !== a ||
      changedElsewhere(prefix + sessionKey(a), a)
    )
      return;
    observed.delete(sessionKey(a));
    write(a, a.progress ? { ...a, acknowledged: true } : undefined);
    publish();
  }
  function setQuiet(next: Quiet) {
    if (next === quiet) return;
    quiet = next;
    try {
      storage?.setItem(preference, String(quiet));
    } catch {}
    if (!quiet) {
      observed.clear();
      for (const a of map.values())
        if (a.progress && !changedElsewhere(prefix + sessionKey(a), a))
          write(a);
    }
    publish();
  }
  // Called only by the live pointer screen. Do not write anything on an
  // ordinary heartbeat or use a changing scan timestamp as evidence of work.
  const observed = new Map<string, { since: number; fingerprint: string }>();
  function tick(
    rows: readonly Session[],
    canShow: (r: SessionPin) => boolean,
    events: readonly IslandEvent[] = [],
  ) {
    const now = clock();
    const current = new Map(rows.map((r) => [sessionKey(r), r]));
    const fresh = new Map<string, number>();
    for (const e of events)
      if (e.kind === "completion" && e.sessionId) {
        const k = sessionKey({ source: e.source, id: e.sessionId });
        fresh.set(k, Math.max(fresh.get(k) ?? 0, Date.parse(e.at) || 0));
      }
    const pending: Alarm[] = [];
    let changed = false;
    for (const [k, al] of map) {
      const id = sessionKey(al);
      const r = current.get(id);
      const resumed =
        al.progress &&
        r &&
        (r.state !== "running" || progress(r).fingerprint !== al.progress);
      if (
        resumed ||
        (al.progress && !quiet) ||
        (fresh.get(id) ?? 0) > al.created ||
        (!al.progress && now - al.due > retention) ||
        (al.progress && !r && now - al.due > retention)
      ) {
        if (changedElsewhere(k, al)) continue;
        write(al);
        changed = true;
        continue;
      }
      if (al.fired || al.due > now || !canShow(al)) continue;
      if (changedElsewhere(k, al)) continue;
      const fired = { ...al, fired: true };
      write(al, fired);
      pending.push(fired);
      changed = true;
    }
    for (const k of observed.keys())
      if (!quiet || current.get(k)?.state !== "running") observed.delete(k);
    if (quiet)
      for (const [key, r] of current) {
        if (r.state !== "running" || !r.id || !r.source) continue;
        const { latest, fingerprint } = progress(r);
        const last = observed.get(key);
        if (!last || last.fingerprint !== fingerprint) {
          // Start with a full observation interval on startup or resume.
          observed.set(key, { fingerprint, since: now });
          continue;
        }
        const since = Math.max(last.since, latest, fresh.get(key) ?? 0);
        if (
          now - since < quiet * minute ||
          !canShow(r) ||
          map.has(prefix + key) ||
          changedElsewhere(prefix + key)
        )
          continue;
        const a: Alarm = {
          source: r.source,
          id: r.id,
          created: now,
          due: now,
          progress: fingerprint,
          fired: true,
        };
        write(r, a);
        pending.push(a);
        changed = true;
      }
    if (changed) publish();
    return pending;
  }
  sync();
  return {
    sync,
    schedule,
    clear,
    setQuiet,
    tick,
    read: () => snapshot,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}
function store() {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}
export const reminders = createReminders(store());
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => reminders.sync(e.key));
export function useReminders() {
  return useSyncExternalStore(reminders.subscribe, reminders.read);
}
// Local display cards share the workbench layout. They never enter the
// engine's completion stream, the reply history or the handoff resolver.
export function reminderLabel(event: IslandEvent, t: Translate) {
  return event.id.startsWith("hud-local:quiet:")
    ? t("No recent activity")
    : event.id.startsWith("hud-local:later:")
      ? t("Task reminder")
      : t("New reply");
}
