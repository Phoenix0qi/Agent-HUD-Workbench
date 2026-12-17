import type { Account, PanelLayout, Quota } from "@agent-hud/protocol";
import { countdown, translate, type Language } from "@agent-hud/ui/format";
import { agentArtworkKey } from "./agent-artwork.ts";
import { blockRows, quotaAccountKey } from "./quota-rows.ts";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

/** Next change is measured from the provider's deadline, not the last poll. */
export function quotaResetTime(
  resetAt: string | null,
  now: number,
  language: Language,
) {
  const at = Date.parse(resetAt ?? "");
  if (!Number.isFinite(at))
    return {
      label: translate(language, "Reset time unavailable"),
      duration: null,
      at: null,
      next: Infinity,
    };
  const left = at - now;
  if (left <= 0)
    return {
      label: translate(language, "Pending update"),
      duration: null,
      at,
      next: Infinity,
    };
  const unit = left >= day ? hour : minute;
  let duration: string;
  if (left >= day)
    duration = `${Math.floor(left / day)}d ${Math.floor((left % day) / hour)}h`;
  else if (left >= minute) duration = countdown(Math.floor(left / 1000));
  else duration = "<1m";
  return {
    label: translate(language, "Resets in {{duration}}", { duration }),
    duration,
    at,
    next: left < minute ? at : now + (left % unit) + 1,
  };
}

export interface ResetAccount {
  key: string;
  label: string;
  current: boolean;
  rows: { quota: Quota; reset: ReturnType<typeof quotaResetTime> }[];
}

/** Readings may be cloned (e.g. Codex freshness), and IDs may recur across accounts. */
export function primaryResetWindow(
  groups: ResetAccount[],
  quota: Quota | undefined,
) {
  if (!quota) return;
  for (const group of groups) {
    const entry = group.rows.find(
      ({ quota: candidate }) =>
        candidate.id === quota.id &&
        candidate.vendor === quota.vendor &&
        quotaAccountKey(candidate) === quotaAccountKey(quota),
    );
    if (entry) return entry;
  }
}

/** A reset belongs to an exact account/window. Its schedule can be known even
 * when the reader has no percentage, or a previous reading just expired. */
export function workbenchResetAccounts(
  agent: string,
  byVendor: ReadonlyMap<string, Quota[]>,
  accounts: Account[] | undefined,
  layout: PanelLayout,
  showReset: boolean,
  now: number,
  language: Language,
) {
  let next = Infinity;
  const groups = new Map<string, ResetAccount>();
  for (const [vendor, rows] of byVendor) {
    const block = layout.blocks?.[vendor];
    if (
      agentArtworkKey(vendor) !== agent ||
      block?.hidden ||
      !(block?.countdown ?? showReset)
    )
      continue;
    for (const row of blockRows(rows, block)) {
      const key = JSON.stringify([vendor, quotaAccountKey(row)]);
      let group = groups.get(key);
      if (!group) {
        const account = row.accountId
          ? accounts?.find((a) => a.id === row.accountId)
          : undefined;
        group = {
          key,
          label: account?.label || row.account || account?.name || "",
          current: account?.current === true,
          rows: [],
        };
        groups.set(key, group);
      }
      const reset = quotaResetTime(row.resetAt, now, language);
      group.rows.push({ quota: row, reset });
      next = Math.min(next, reset.next);
    }
  }
  const sorted = [...groups.values()].sort(
    (a, b) => Number(b.current) - Number(a.current),
  );
  return { groups: sorted, next };
}
