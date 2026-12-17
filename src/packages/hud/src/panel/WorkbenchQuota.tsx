import type { Account, PanelLayout, Quota } from "@agent-hud/protocol";
import { useFormat, useT } from "@agent-hud/ui/format-context";
import {
  quotaPercent,
  quotaPercentLabel,
  tokensShort,
} from "@agent-hud/ui/format";
import { agentVendorName } from "../agent-artwork";
import { resetPassed } from "../held-reading";
import { balanceText } from "../balance-rows";
import { usePanelServices } from "../PanelContext";
import type { WorkbenchReading } from "../workbench-readings";
import { oldestReading } from "../reading-age";
import { ReadingAge } from "./ReadingAge";
import { useListedSessions } from "./listed-sessions";
import type { Logo } from "./theme";
import { workbenchResetAccounts, primaryResetWindow } from "../workbench-reset";
import {
  ResetTime,
  WorkbenchResetRows,
  useResetClock,
} from "./WorkbenchResetRows";
import "./workbench-quota.css";

export function WorkbenchQuota({
  readings,
  rowsByVendor,
  accounts,
  layout,
  showReset,
  active,
  Logo,
  light,
  onStats,
}: {
  readings: WorkbenchReading[];
  rowsByVendor: ReadonlyMap<string, Quota[]>;
  accounts?: Account[];
  layout: PanelLayout;
  showReset: boolean;
  active: boolean;
  Logo: Logo;
  light: boolean;
  onStats?: () => void;
}) {
  const { language, quotaDisplay } = useFormat();
  const t = useT();
  const services = usePanelServices();
  const navigation = useListedSessions();
  const now = Date.now();
  const cards = readings.map((reading) => {
    const resets = workbenchResetAccounts(
      reading.key,
      rowsByVendor,
      accounts,
      layout,
      showReset,
      now,
      language,
    );
    const quota = reading.kind === "quota" ? reading.quota : undefined;
    const primary = primaryResetWindow(resets.groups, quota);
    const summaryOnly = reading.key === "antigravity";
    const next = summaryOnly ? (primary?.reset.next ?? Infinity) : resets.next;
    return { reading, quota, resets, primary, summaryOnly, next };
  });
  useResetClock(active, Math.min(...cards.map((card) => card.next)));
  return (
    <section className="hud-workbench-quota" aria-label={t("Quota")}>
      <strong className="hud-workbench-quota-title">{t("Quota")}</strong>
      <div className="hud-workbench-quota-grid">
        {cards.map(({ reading, quota, resets, primary, summaryOnly }) => {
          const name = agentVendorName(reading.key);
          const account = quota?.accountId
            ? accounts?.find((a) => a.id === quota.accountId)
            : undefined;
          let label: string;
          let value: string;
          if (reading.kind === "quota") {
            label = quotaDisplay === "remaining" ? t("Remaining") : t("Used");
            value = quotaPercentLabel(
              resetPassed(reading.quota, now)
                ? null
                : reading.quota.usedPercent,
              quotaDisplay,
            );
          } else if (reading.kind === "balance") {
            label = t("Balance");
            value = balanceText(reading.accounts, language) ?? "";
          } else if (reading.kind === "usage") {
            label = t("Last 24 hours");
            value = `${tokensShort(reading.tokens)} tok`;
          } else {
            label = t("No current reading");
            value = "—";
          }
          const used =
            quota && !resetPassed(quota, now) ? quota.usedPercent : null;
          const share = quotaPercent(used, quotaDisplay);
          const wordSpace =
            language.startsWith("zh") || language === "ja" ? "" : " ";
          return (
            <button
              key={reading.key}
              type="button"
              className="hud-workbench-reading"
              data-hud-block={reading.key}
              data-reading={reading.kind}
              data-low={(used != null && used >= 90) || undefined}
              title={[name, label, value, primary?.reset.label]
                .filter(Boolean)
                .join(" · ")}
              disabled={!onStats && !services?.selectProvider}
              onClick={() => {
                if (navigation && onStats) {
                  navigation.openStats({
                    tab: "tokens",
                    source: reading.source,
                  });
                  return;
                }
                services?.selectProvider?.(reading.source);
                onStats?.();
              }}
            >
              <span className="hud-workbench-icon" aria-hidden="true">
                <Logo source={reading.key} size={15} light={light} />
              </span>
              <strong className="hud-workbench-summary">
                <span className="hud-workbench-name">{name}</span>
                <span className="hud-workbench-metrics">
                  <span className="hud-workbench-value">
                    {reading.kind === "quota" && label + wordSpace}
                    {(reading.kind === "balance" ||
                      reading.kind === "missing") && (
                      <span className="sr-only">{label} </span>
                    )}
                    {value}
                  </span>
                  {primary?.reset.duration && (
                    <span className="hud-workbench-deadline">
                      <span aria-hidden="true">· </span>
                      <ResetTime
                        entry={primary}
                        language={language}
                        className="hud-workbench-primary-reset"
                      />
                    </span>
                  )}
                </span>
              </strong>
              {share != null && (
                <span className="hud-quota-meter" aria-hidden>
                  <span style={{ width: share + "%" }} />
                </span>
              )}
              <WorkbenchResetRows
                agentName={name}
                usageLabel={reading.kind === "usage" ? label : undefined}
                groups={summaryOnly ? [] : resets.groups}
                primary={primary}
                quota={summaryOnly ? undefined : quota}
                accountLabel={account?.label || quota?.account || account?.name}
                language={language}
                display={quotaDisplay ?? "consumed"}
                now={now}
              />
              {reading.kind === "quota" && reading.source === "codex" && (
                <ReadingAge observedAt={reading.quota.observedAt} />
              )}
              {reading.kind === "balance" && reading.source === "deepseek" && (
                <ReadingAge observedAt={oldestReading(reading.accounts)} />
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
