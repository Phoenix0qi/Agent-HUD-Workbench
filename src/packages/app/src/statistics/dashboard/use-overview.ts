import { useEffect, useMemo, useState } from "react";
import type {
  NativeMethod,
  PlanValueResponse,
  QuotaHistoryResponse,
  StatisticsQuery,
  StatisticsResponse,
  StatisticsTokenKind,
} from "@agent-hud/protocol";
import { useCoreQuery } from "../../lib/use-core-query";
import { storageKeys } from "../../lib/storage-keys";
import {
  addDays,
  dayStart,
  heatmapSpan,
  rangeIds,
  startOfDay,
  type Range,
  type Span,
} from "./model";

type Action = (
  method: NativeMethod,
  params?: Record<string, unknown>,
) => Promise<unknown>;

/** What the Usage page reads from Core: the range for the agents and models
 * picked; the heatmap's year for every agent (the chips list the agents in
 * it, and the heatmap draws the picked ones' series); and the plans. Money
 * always prices every token kind, as the plan value does. Only the latest
 * query and revision publish; no answer updates the Snapshot. */
export function useOverview({
  action,
  revision,
  active,
  span,
  end,
  kinds,
  providers,
  models,
  timeZone,
  accounts,
  quotaSpan,
  reading,
  retry,
  rangeKey,
}: {
  action: Action;
  revision: number;
  active: boolean;
  span: Span;
  end: number;
  kinds: StatisticsTokenKind[];
  providers: string[] | null;
  models: string[] | null;
  timeZone: string;
  /** Changes when a signed-in account or its plan does. */
  accounts: string;
  /** The quota days' stretch: its first local midnight to the latest reading. */
  quotaSpan: { from: number; to: number };
  /** While indexing, old days as well as today's usage can still change. */
  reading: boolean;
  /** An explicit retry must reach all sections, even a historical day whose span is fixed. */
  retry: number;
  /** The picked range ("30d", or the day picked): with the filters, what
   * makes a shown answer outdated, unlike its end moving with the clock. */
  rangeKey: string;
}) {
  const checked = async (
    method: NativeMethod,
    params?: Record<string, unknown>,
  ) => {
    const response = (await action(method, params)) as StatisticsResponse;
    if (response.dataRevision < revision)
      throw new Error(
        "Statistics are catching up with the current ledger. Try refreshing again.",
      );
    return response;
  };
  const query: StatisticsQuery = useMemo(
    () => ({
      from: new Date(span.from).toISOString(),
      to: new Date(span.to).toISOString(),
      bucketMinutes: span.bucketMinutes,
      tokenKinds: kinds,
      costKinds: "all",
      ...(providers === null ? {} : { providers }),
      ...(models === null ? {} : { models }),
      timeZone,
    }),
    [span, kinds, providers, models, timeZone],
  );
  const filters = JSON.stringify({ kinds, providers, models, timeZone });
  const range = useCoreQuery<StatisticsResponse>(
    checked,
    "statistics",
    query,
    active,
    revision,
    `${rangeKey}|${filters}`,
    retry,
  );
  // Let the range follow the live ledger without rebuilding a year of days
  // on each token. useCoreQuery re-reads when the tab becomes active again;
  // window focus, explicit Retry and incoming history also force a read.
  const [focus, setFocus] = useState(0);
  useEffect(() => {
    if (!active) return;
    const refresh = () => setFocus((value) => value + 1);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [active]);
  const yearQuery: StatisticsQuery = useMemo(() => {
    const { from, to } = heatmapSpan(end);
    return {
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
      bucketMinutes: 1440,
      tokenKinds: kinds,
      costKinds: "all",
      timeZone,
    };
  }, [end, kinds, timeZone]);
  const year = useCoreQuery<StatisticsResponse>(
    checked,
    "statistics",
    yearQuery,
    active,
    reading ? `${focus}|${revision}` : focus,
    JSON.stringify({ kinds, timeZone }),
    retry,
  );
  const plans = useCoreQuery<PlanValueResponse>(
    action,
    "plan_value",
    { hiddenModels: [] },
    active,
    `${revision}|${accounts}`,
    undefined,
    retry,
  );
  const quota = useCoreQuery<QuotaHistoryResponse>(
    action,
    "quota_history",
    {
      from: new Date(quotaSpan.from).toISOString(),
      to: new Date(quotaSpan.to).toISOString(),
    },
    active,
    undefined,
    rangeKey,
    retry,
  );
  // Each answer a filter change waits for, and how long the last one took.
  const pending = useMemo(
    () => ({
      range: { active: range.pending, expected: range.expected },
      year: { active: year.pending, expected: year.expected },
      quota: { active: quota.pending, expected: quota.expected },
    }),
    [
      range.pending,
      range.expected,
      year.pending,
      year.expected,
      quota.pending,
      quota.expected,
    ],
  );
  return {
    data: range.data,
    quota: quota.data,
    error: range.error ?? year.error ?? plans.error ?? quota.error,
    rangeFailed: !range.data && !!range.error,
    yearFailed: !year.data && !!year.error,
    plansFailed: !plans.data && !!plans.error,
    loading: !range.data && !range.error && range.fetching,
    year: year.data,
    plans: plans.data,
    pending,
  };
}

/** The page's range, kept between visits; a day picked on the heatmap is
 * not kept. */
export function useSavedRange(): [Range, (range: Range) => void] {
  const [range, setRange] = useState<Range>(() => {
    try {
      const id = localStorage.getItem(storageKeys.statisticsRange);
      if (id && (rangeIds as string[]).includes(id)) return { id } as Range;
    } catch {
      // A page without storage starts at 30 days.
    }
    return { id: "30d" };
  });
  const keep = (next: Range) => {
    setRange(next);
    if (next.id !== "day")
      try {
        localStorage.setItem(storageKeys.statisticsRange, next.id);
      } catch {
        // The range is a convenience; nothing to keep without storage.
      }
  };
  return [range, keep];
}

/** The quota days' stretch for the page's range: the range's days up to its
 * last, a week at the least, running to the latest reading so a window read
 * again moves its end. */
export function useQuotaSpan(
  range: Range,
  end: number,
  quotas: { id: string; observedAt?: string | null }[],
  active: boolean,
) {
  const readings = quotas
    .map((quota) => `${quota.id}@${quota.observedAt ?? ""}`)
    .join("|");
  const [latest, setLatest] = useState(end);
  useEffect(() => {
    if (active) setLatest(Date.now());
  }, [end, readings, active]);
  const last = range.id === "day" ? dayStart(range.day) : startOfDay(end);
  const count = { "30d": 30, "90d": 90, "1y": 365 }[range.id as string] ?? 7;
  const first = addDays(last, 1 - count);
  const to = Math.min(latest, addDays(last, 1));
  const span = useMemo(() => ({ from: first, to }), [first, to]);
  return { first, count, span };
}
