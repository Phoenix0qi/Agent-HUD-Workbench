/** Age the source's observation, even if the collector is still publishing new snapshots. */
export const readingLifetimeMs = 15 * 60_000;

export function readingOverdue(
  observedAt: string | null | undefined,
  now: number,
): boolean {
  return !!observedAt && now - Date.parse(observedAt) >= readingLifetimeMs;
}

/** An aggregated value is only as fresh as its oldest contributing reading. */
export function oldestReading(
  rows: ReadonlyArray<{ observedAt?: string | null }>,
): string | undefined {
  let oldest: string | undefined;
  let earliest = Infinity;
  for (const row of rows) {
    const time = row.observedAt ? Date.parse(row.observedAt) : NaN;
    if (time < earliest) {
      earliest = time;
      oldest = row.observedAt!;
    }
  }
  return oldest;
}
