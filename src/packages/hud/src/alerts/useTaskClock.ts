import { useEffect, useRef } from "react";
import type { IslandEvent, Snapshot, Session } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { clientID, vendorKey } from "../model";
import { usePanelServices } from "../PanelContext";
import { reminders, useReminders } from "../panel/task-reminders";
import { sessionKey } from "../panel/session-pins";

// Use the same local queue as reply cards, never the client's event stream.
// The webview on the pointer screen is responsible for delivery.
// Wall-clock deadlines survive timer throttling, sleep and a HUD restart.
export function useTaskClock(
  snapshot: Snapshot,
  enabled: boolean,
  displayed: string[],
  show: (news: IslandEvent[]) => void,
) {
  const services = usePanelServices();
  const t = useT();
  const state = useReminders();
  const live = useRef({ snapshot, services, displayed, show, t });
  live.current = { snapshot, services, displayed, show, t };
  const active =
    enabled &&
    !!services?.chat &&
    !services.pictureProjectKey &&
    snapshot.mode === "live";
  useEffect(() => {
    if (!active || (!state.alarms.length && !state.quiet)) return;
    let stopped = false;
    function run() {
      if (stopped) return;
      const { snapshot: s, services, displayed, show, t } = live.current;
      if (s.connection?.status !== "connected") return;
      const eligible = (row: Pick<Session, "source" | "id">) => {
        const prefs = services?.sources?.[clientID(s, row.source, row.id)];
        return (
          s.settings.liveStatus !== false &&
          prefs?.live !== false &&
          prefs?.reminders !== false &&
          displayed.includes(vendorKey(row.source))
        );
      };
      const pending = reminders.tick(
        s.sessions,
        eligible,
        s.islandEvents?.items,
      );
      if (!pending.length) return;
      const lookup = new Map(s.sessions.map((row) => [sessionKey(row), row]));
      const now = Date.now();
      // Coalesce a burst after wake. Every due row remains in the queue.
      const cards = pending.sort((a, b) => a.due - b.due).slice(0, 2);
      show(
        cards.map((a, i) => {
          const row = lookup.get(sessionKey(a));
          const quiet = !!a.progress;
          const mins = quiet
            ? state.quiet
            : Math.round((a.due - a.created) / 60000);
          return {
            id:
              "hud-local:" +
              (quiet ? "quiet" : "later") +
              ":" +
              a.created +
              ":" +
              sessionKey(a),
            kind: "completion",
            sessionId: a.id,
            source: a.source,
            at: new Date(now).toISOString(),
            title: row?.title,
            cwd: row?.cwd,
            model: row?.model,
            message:
              (quiet
                ? t(
                    "Running without visible updates for {{minutes}} minutes. Check the original window.",
                    { minutes: mins },
                  )
                : t(
                    "You asked to revisit this conversation in {{minutes}} minutes.",
                    { minutes: mins },
                  )) +
              (pending.length > 2 && i === 1
                ? " " +
                  t("{{count}} more reminders in the queue.", {
                    count: pending.length - 2,
                  })
                : ""),
          };
        }),
      );
    }
    function check() {
      if (navigator.locks)
        void navigator.locks.request("agenthud-reminders", run).catch(() => {
          if (!stopped) run();
        });
      else run();
    }
    const due = state.alarms.find((a) => !a.fired)?.due;
    const immediate = setTimeout(check, 0);
    const next =
      due && due > Date.now()
        ? setTimeout(check, Math.max(0, due - Date.now()))
        : undefined;
    const tick = setInterval(check, 15000);
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      clearTimeout(immediate);
      clearTimeout(next);
      clearInterval(tick);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [active, state]);
}
