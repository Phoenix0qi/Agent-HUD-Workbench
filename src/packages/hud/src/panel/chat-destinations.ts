import { useState, useEffect } from "react";
import type { SessionChatServices } from "../PanelContext";
import {
  busyRead,
  mergeDestinations,
  type Destinations,
} from "./destination-state";

export function useChatDestinations(
  service: SessionChatServices | undefined,
  enabled = true,
  id?: string,
  client?: string,
  startsOnly = false,
) {
  const key = JSON.stringify([startsOnly, client, id]);
  const [state, setState] = useState<{
    key: string;
    service: SessionChatServices;
    targets?: Destinations;
    error?: string;
  }>();
  const [attempt, refresh] = useState(0);
  const current =
    state?.key === key && state.service === service ? state : undefined;
  const [reading, setReading] = useState(false);
  useEffect(() => {
    if (!enabled || !service) return;
    const chat = service;
    let cancelled = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      setReading(true);
      try {
        const next = await chat.targets(id, client, startsOnly);
        if (!cancelled) {
          failures = startsOnly && next.catalogPending ? failures + 1 : 0;
          setState((previous) => ({
            key,
            service: chat,
            targets: mergeDestinations(
              previous?.key === key && previous.service === chat
                ? previous.targets
                : undefined,
              next,
            ),
          }));
        }
      } catch (cause) {
        if (!cancelled) {
          failures += 1;
          setState((previous) => ({
            key,
            service: chat,
            targets:
              (startsOnly || (id && client && busyRead(String(cause)))) &&
              previous?.key === key &&
              previous.service === chat
                ? previous.targets
                : undefined,
            error: String(cause),
          }));
        }
      } finally {
        if (!cancelled) {
          setReading(false);
          // Never retry a submission. Poll just the list, one read at a time.
          const delay = failures
            ? Math.min(12000, 800 * 2 ** (failures - 1))
            : id && client
              ? 3000
              : 12000;
          timer = setTimeout(read, delay);
        }
      }
    }
    void read();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, service, id, client, startsOnly, attempt, key]);
  return {
    targets: current?.targets,
    error: current?.error ?? "",
    reading,
    retry: () => refresh((n) => n + 1),
  };
}
