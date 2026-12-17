// The daily heatmap's rules: its days week by week, their levels and what
// they say in words. Days are the Mac's local calendar days.
import type { StatisticsResponse } from "@agent-hud/protocol";
import {
  addDays,
  dayKey,
  modelAgents,
  startOfDay,
  weekStart,
} from "./model.ts";

export interface Day {
  key: string;
  start: number;
  value: number;
  /** The day lies before the record starts or after today. */
  outside: boolean;
  detail?: {
    cost: number;
    sessions: number | null;
    models: Record<string, number>;
    available: StatisticsResponse["available"];
  };
}

// When possible, display today's live total from the current range query
// without asking Core to build a year of days after each ledger change.
// During a filter switch, the range may still belong to the last selection.
function coversCalendar(
  year: StatisticsResponse,
  range: StatisticsResponse,
  agents: string[] | null,
) {
  const q = range.query;
  const filter = q.providers;
  return (
    range.dataRevision > year.dataRevision &&
    q.bucketMinutes === 1440 &&
    !q.models &&
    q.timeZone === year.query.timeZone &&
    q.tokenKinds.join() === year.query.tokenKinds.join() &&
    (!filter || (agents !== null && agents.every((id) => filter.includes(id))))
  );
}

/** The heatmap's days, Monday first, the last `count` weeks (a year at the
 * most), with each day's counted tokens: in all, or the picked agents'. Days
 * before the record starts are marked outside. */
export function heatmapDays(
  data: StatisticsResponse,
  agents: string[] | null,
  now: number,
  count: number,
  range: StatisticsResponse | null = null,
): { weeks: Day[][]; first: number | null } {
  const values = new Map<string, Pick<Day, "value" | "detail">>();
  let first: number | null = null;
  const take = (source: StatisticsResponse) => {
    const series = agents
      ? source.providers.filter((provider) => agents.includes(provider.id))
      : null;
    const owners = agents ? modelAgents(source) : null;
    source.buckets.forEach((bucket, index) => {
      const start = Date.parse(bucket.timestamp);
      const value = series
        ? series.reduce(
            (sum, provider) => sum + (provider.series[index] ?? 0),
            0,
          )
        : bucket.selectedTokens;
      if (bucket.selectedTokens > 0 && (first === null || first > start))
        first = start;
      const cost =
        agents && owners
          ? Object.entries(bucket.modelCostsUSD ?? {})
              .filter(([model]) => agents.includes(owners.get(model) ?? ""))
              .reduce((sum, [, value]) => sum + value, 0)
          : (bucket.costUSD ?? 0);
      values.set(dayKey(start), {
        value,
        detail: {
          cost,
          sessions: agents ? null : (bucket.sessions ?? null),
          models: bucket.models,
          available: source.available,
        },
      });
    });
  };
  take(data);
  if (range && coversCalendar(data, range, agents)) take(range);
  const thisWeek = weekStart(now);
  const from = addDays(thisWeek, -(Math.max(1, Math.min(53, count)) - 1) * 7);
  const today = startOfDay(now);
  const weeks: Day[][] = [];
  for (let week = from; week <= thisWeek; week = addDays(week, 7)) {
    const days: Day[] = [];
    for (let offset = 0; offset < 7; offset++) {
      const start = addDays(week, offset);
      const key = dayKey(start);
      days.push({
        key,
        start,
        ...(values.get(key) ?? { value: 0 }),
        outside: start > today || (first !== null && start < startOfDay(first)),
      });
    }
    weeks.push(days);
  }
  return { weeks, first };
}

/** The level, 0–4, of each value: 0 for none, then the quartiles of the
 * days that have any, so one huge day does not wash the rest out. */
export function quartileLevels(values: number[]): (value: number) => number {
  const sorted = values.filter((value) => value > 0).sort((a, b) => a - b);
  if (!sorted.length) return () => 0;
  const at = (share: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
  const cuts = [at(0.25), at(0.5), at(0.75)];
  return (value) =>
    value <= 0 ? 0 : 1 + cuts.filter((cut) => value > cut).length;
}

export interface DayFacts {
  activeDays: number;
  recordedDays: number;
  average: number | null;
  busiest: Day | null;
  streak: number;
  longest: number;
}

/** What the heatmap says in words: active days of the recorded ones, the
 * average active day, the busiest day, and the current and longest runs of
 * active days. */
export function dayFacts(weeks: Day[][]): DayFacts {
  const days = weeks.flat().filter((day) => !day.outside);
  const active = days.filter((day) => day.value > 0);
  let busiest: Day | null = null;
  for (const day of active)
    if (!busiest || day.value > busiest.value) busiest = day;
  let run = 0;
  let longest = 0;
  for (const day of days) {
    run = day.value > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  // Today still counts toward the run while it has nothing yet.
  let streak = 0;
  for (let index = days.length - 1; index >= 0; index--) {
    if (days[index].value > 0) streak++;
    else if (index !== days.length - 1) break;
  }
  return {
    activeDays: active.length,
    recordedDays: days.length,
    average: active.length
      ? active.reduce((sum, day) => sum + day.value, 0) / active.length
      : null,
    busiest,
    streak,
    longest,
  };
}
