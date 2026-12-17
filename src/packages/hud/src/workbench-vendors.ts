import type { PanelLayout, Snapshot } from "@agent-hud/protocol";
import { snapshotLanguage, tokensShort } from "@agent-hud/ui/format";
import { agentArtworkKey, agentVendorName } from "./agent-artwork.ts";
import { balanceLevel, balanceText } from "./balance-rows.ts";
import type { HUDVendor } from "./model.ts";
import { workbenchReadings } from "./workbench-readings.ts";

/** Use the very same current reading for the resting mark and its panel.
 * A selected client may have no inventory row or quota yet. */
export function workbenchVendors(
  snapshot: Snapshot,
  layout: PanelLayout,
  now: number,
): HUDVendor[] {
  const language = snapshotLanguage(snapshot);
  return workbenchReadings(snapshot, layout, now).map((row) => {
    const sessions = snapshot.sessions.filter(
      (s) => agentArtworkKey(s.source) === row.key,
    );
    const quota = row.kind === "quota" ? row.quota : undefined;
    const accounts = row.kind === "balance" ? row.accounts : [];
    return {
      key: row.key,
      name: agentVendorName(row.source),
      used: quota?.status === "stale" ? null : (quota?.usedPercent ?? null),
      heldUsed: quota?.status === "stale" ? quota.usedPercent : null,
      level: accounts.some((account) => account.stale)
        ? "stale"
        : (quota?.status ?? balanceLevel(accounts) ?? "stale"),
      working: sessions.filter(
        (s) => s.state === "running" || s.state === "waiting",
      ).length,
      waiting: snapshot.approvals.filter(
        (a) => agentArtworkKey(a.source) === row.key,
      ).length,
      balance: balanceText(accounts, language),
      balanceShort: balanceText(accounts, language, true),
      usage: row.kind === "usage" ? tokensShort(row.tokens) : null,
      quotas: row.kind === "quota" ? row.windows : [],
      sessions,
    };
  });
}
