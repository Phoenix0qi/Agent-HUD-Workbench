import type { Snapshot } from "@agent-hud/protocol";
import {
  agentVendorName,
  quotaAccountKey,
  resetPassed,
  vendorKey,
} from "@agent-hud/hud/model";
import {
  dateFormat,
  locale,
  localeDateTime,
  moneyShort,
  quotaPercentLabel,
} from "@agent-hud/ui/format";
import { useFormat, useT } from "@agent-hud/ui/format-context";
import type { StatsTheme } from "../StatsTheme";
import { Panel } from "./Panel";

/** Current readings exist independently of indexed token usage and quota history. */
export function CurrentReadings({
  snapshot,
  providers,
  theme,
}: {
  snapshot: Snapshot;
  providers: string[] | null;
  theme: StatsTheme;
}) {
  const t = useT();
  const { language, quotaDisplay } = useFormat();
  const selected = providers && new Set(providers.map(vendorKey));
  const includes = (vendor: string) =>
    !selected || selected.has(vendorKey(vendor));
  const quotas = snapshot.quotas.filter((q) => includes(q.vendor));
  const balances = snapshot.billing.filter((b) => includes(b.vendor));
  const name = (vendor: string) =>
    snapshot.providers.find((p) => p.id === vendor)?.name ||
    agentVendorName(vendor);
  const accountName = (
    vendor: string,
    id?: string | null,
    fallback?: string | null,
  ) => {
    const account = snapshot.accounts?.find(
      (item) => item.provider === vendor && item.id === id,
    );
    return account?.label || account?.name || fallback || "—";
  };
  const format = dateFormat(locale(language), localeDateTime);
  const resetTime = (at: string | null | undefined, fallback: string) => {
    const stamp = Date.parse(at ?? "");
    return at && Number.isFinite(stamp) ? (
      <time dateTime={at}>{format.format(stamp)}</time>
    ) : (
      fallback
    );
  };
  return (
    <div
      id="current-agent-readings"
      data-usage-details
      style={{ scrollMarginTop: 110 }}
    >
      <Panel
        area="readings"
        title={t("Current quotas and balances")}
        theme={theme}
      >
        {quotas.length || balances.length ? (
          <table className="stats-current-readings">
            <thead>
              <tr>
                <th>{t("Agent")}</th>
                <th>{t("Account")}</th>
                <th>{t("Reading")}</th>
                <th>{t("Value")}</th>
                <th>{t("Reset")}</th>
              </tr>
            </thead>
            <tbody>
              {quotas.map((q) => {
                const used = resetPassed(q, Date.now()) ? null : q.usedPercent;
                return (
                  <tr
                    key={JSON.stringify([q.vendor, quotaAccountKey(q), q.id])}
                    data-reading-provider={q.vendor}
                    data-quota-id={q.id}
                  >
                    <td>{name(q.vendor)}</td>
                    <td>{accountName(q.vendor, q.accountId, q.account)}</td>
                    <td title={q.name}>{q.name || q.shortLabel}</td>
                    <td>
                      {t(quotaDisplay === "remaining" ? "Remaining" : "Used")}{" "}
                      {quotaPercentLabel(used, quotaDisplay)}
                      {q.status === "stale" && <small> · {t("Stale")}</small>}
                    </td>
                    <td>{resetTime(q.resetAt, t("Reset time unavailable"))}</td>
                  </tr>
                );
              })}
              {balances.map((b) => (
                <tr
                  key={JSON.stringify([
                    b.vendor,
                    b.accountId || b.label,
                    b.currency,
                    b.id,
                  ])}
                  data-reading-provider={b.vendor}
                  data-balance-id={b.id}
                >
                  <td>{name(b.vendor)}</td>
                  <td>{accountName(b.vendor, b.accountId, b.label)}</td>
                  <td>{t("API balance")}</td>
                  <td>
                    {Number.isFinite(b.amount)
                      ? moneyShort(b.amount, b.currency, language)
                      : "—"}
                    {b.stale && <small> · {t("Stale")}</small>}
                  </td>
                  <td>{resetTime(b.resetAt, "—")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <span style={{ color: theme.secondary }}>
            {t("No current reading")}
          </span>
        )}
      </Panel>
    </div>
  );
}
