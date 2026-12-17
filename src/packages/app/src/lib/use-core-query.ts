import { useEffect, useRef, useState } from "react";
import type { NativeMethod } from "@agent-hud/protocol";

/** The least time between a request and the next for newer data. */
const SPACING_MS = 1_500;
const WAIT_MS = 12_000;
// A native invocation cannot be cancelled. Two slots let a filter change
// start before the previous selection finishes. Reserve one more for Retry.
const MAX_IN_FLIGHT = 2;
const TIMEOUT = "The local usage service is taking too long to respond.";

type Action = (
  method: NativeMethod,
  params?: Record<string, unknown>,
) => Promise<unknown>;

/** A filter change starts its own read. Clock and ledger updates for the same
 * filters share one read at a time, so a busy ledger still produces visible
 * results. After each answer, read the newest parameters if needed. */
export function useCoreQuery<T>(
  action: Action,
  method: NativeMethod,
  params: object,
  active: boolean,
  refresh?: unknown,
  filters?: string,
  retry = 0,
) {
  const key = JSON.stringify(params);
  const selection = filters ?? key;
  const latest = useRef({ action, key, refresh, retry });
  latest.current = { action, key, refresh, retry };
  const inFlight = useRef(0);
  const lastRetry = useRef(retry);
  const wake = useRef<(() => void) | null>(null);
  const [answer, setAnswer] = useState<{
    data: T;
    selection: string;
    ms: number;
  } | null>(null);
  const [failure, setFailure] = useState<{
    selection: string;
    message: string;
  } | null>(null);
  const [fetching, setFetching] = useState(active);

  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let current: { retry: number; timedOut: boolean } | null = null;
    let timer: number | undefined;
    let deadline: number | undefined;
    let nextStart = 0;
    let last: { key: string; refresh: unknown; retry: number } | undefined;
    const showTimeout = () => {
      setFetching(false);
      setFailure({ selection, message: TIMEOUT });
    };
    const read = async () => {
      const request = latest.current;
      if (
        disposed ||
        timer !== undefined ||
        (current && (!current.timedOut || current.retry === request.retry)) ||
        (last?.key === request.key &&
          last.refresh === request.refresh &&
          last.retry === request.retry)
      )
        return;
      const limit = MAX_IN_FLIGHT + Number(request.retry !== lastRetry.current);
      if (inFlight.current >= limit) {
        if (!current && deadline === undefined) {
          setFetching(true);
          deadline = window.setTimeout(showTimeout, WAIT_MS);
        }
        return;
      }

      const started = Date.now();
      if (started < nextStart) {
        timer = window.setTimeout(() => {
          timer = undefined;
          void read();
        }, nextStart - started);
        return;
      }
      const attempt = { retry: request.retry, timedOut: false };
      current = attempt;
      inFlight.current++;
      lastRetry.current = request.retry;
      last = request;
      nextStart = started + SPACING_MS;
      setFetching(true);
      window.clearTimeout(deadline);
      deadline = window.setTimeout(() => {
        attempt.timedOut = true;
        showTimeout();
      }, WAIT_MS);
      try {
        const value = await request.action(method, JSON.parse(request.key));
        if (disposed || current !== attempt) return;
        setAnswer({ data: value as T, selection, ms: Date.now() - started });
        setFailure(null);
      } catch (error) {
        if (disposed || current !== attempt) return;
        setFailure({
          selection,
          message: error instanceof Error ? error.message : String(error),
        });
      } finally {
        inFlight.current--;
        if (!disposed && current === attempt) {
          window.clearTimeout(deadline);
          deadline = undefined;
          current = null;
          setFetching(false);
        }
        wake.current?.();
      }
    };
    wake.current = read;
    void read();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.clearTimeout(deadline);
      wake.current = null;
    };
  }, [method, selection, active]);
  useEffect(() => {
    wake.current?.();
  }, [key, refresh, retry]);

  const error = failure?.selection === selection ? failure.message : null;
  return {
    data:
      error && answer?.selection !== selection ? null : (answer?.data ?? null),
    error,
    fetching,
    pending:
      active && answer !== null && answer.selection !== selection && !error,
    expected: answer?.ms ?? null,
  };
}
