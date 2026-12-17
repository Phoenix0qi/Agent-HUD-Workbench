import type {
  BillingAccount,
  PanelLayout,
  Quota,
  Snapshot,
} from "@agent-hud/protocol";
import { agentArtworkKey } from "./agent-artwork.ts";
import { visibleBalances } from "./balance-rows.ts";
import { liveWindow, resetPassed } from "./held-reading.ts";
import { blockRows } from "./quota-rows.ts";
import { recentUsage } from "./recent-usage.ts";
import { readingOverdue } from "./reading-age.ts";
import { selectedWorkbenchAgents } from "./workbench-agents.ts";

export type WorkbenchReading =
  | {
      key: string;
      source: string;
      kind: "quota";
      quota: Quota;
      windows: Quota[];
    }
  | { key: string; source: string; kind: "balance"; accounts: BillingAccount[] }
  | { key: string; source: string; kind: "usage"; tokens: number }
  | { key: string; source: string; kind: "missing" };

/** Keep each selected source in place when its current reading disappears. */
export function workbenchReadings(
  snapshot: Snapshot,
  layout: PanelLayout,
  now: number,
): WorkbenchReading[] {
  const current = new Set(
    snapshot.accounts?.filter((a) => a.current).map((a) => a.id),
  );
  const readings: WorkbenchReading[] = [];
  for (const key of selectedWorkbenchAgents(layout)) {
    const blocks = layout.blocks ?? {};
    const sources = snapshot.providers.filter(
      (p) => agentArtworkKey(p.id) === key,
    );
    const quotaRows = snapshot.quotas
      .filter(
        (q) =>
          agentArtworkKey(q.vendor) === key &&
          Number.isFinite(q.usedPercent) &&
          !blocks[q.vendor]?.hidden &&
          blockRows([q], blocks[q.vendor]).length,
      )
      .map((q): Quota => {
        if (q.vendor !== "codex") return q;
        const observedAt =
          q.observedAt ??
          sources.find((p) => p.id === q.vendor)?.accountStatus?.checkedAt;
        return {
          ...q,
          observedAt,
          status: readingOverdue(observedAt, now) ? "stale" : q.status,
        };
      });
    const eligible = quotaRows.filter(
      (q) =>
        liveWindow(q, now) ||
        (q.vendor === "codex" &&
          readingOverdue(q.observedAt, now) &&
          !resetPassed(q, now)),
    );
    const currentRows = eligible.filter(
      (q) => q.accountId && current.has(q.accountId),
    );
    const accountRows = currentRows.length ? currentRows : eligible;
    const live = accountRows.filter((q) => liveWindow(q, now));
    const windows = live.length ? live : accountRows;
    // A dated, past-due reading still names the value the HUD actually saw.
    const quota = windows.reduce<Quota | undefined>(
      (prev, q) => (!prev || q.usedPercent! > prev.usedPercent! ? q : prev),
      undefined,
    );
    if (quota) {
      readings.push({
        key,
        source: quota.vendor,
        kind: "quota",
        quota,
        windows,
      });
      continue;
    }
    const accounts = snapshot.billing
      .filter((account) => {
        const layout = blocks[`api:${account.vendor}`];
        return (
          agentArtworkKey(account.vendor) === key &&
          !layout?.hidden &&
          Number.isFinite(account.amount) &&
          visibleBalances([account], layout).length > 0
        );
      })
      .map((account) => {
        if (account.vendor !== "deepseek") return account;
        const observedAt =
          account.observedAt ??
          sources.find((p) => p.id === account.vendor)?.accountStatus
            ?.checkedAt;
        return {
          ...account,
          observedAt,
          stale: account.stale || readingOverdue(observedAt, now),
        };
      });
    if (accounts.length) {
      readings.push({
        key,
        source: accounts[0].vendor,
        kind: "balance",
        accounts,
      });
      continue;
    }
    const enabled = sources.filter((p) => p.enabled && !blocks[p.id]?.hidden);
    const usage = recentUsage({ providers: enabled }, key);
    if (usage) {
      readings.push({
        key,
        source: enabled[0].id,
        kind: "usage",
        tokens: usage.tokens,
      });
    } else {
      readings.push({ key, source: sources[0]?.id ?? key, kind: "missing" });
    }
  }
  return readings;
}
