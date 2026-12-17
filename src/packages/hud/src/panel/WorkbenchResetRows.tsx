import { useEffect, useReducer } from "react";
import {
  dateFormat,
  quotaPercentLabel,
  type QuotaDisplay,
  localeDateTime,
  type Language,
} from "@agent-hud/ui/format";
import type { Quota } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { quotaShortName } from "../model";
import type { ResetAccount } from "../workbench-reset";

/** A single clock for all visible cards; no provider queries or hidden timers. */
export function useResetClock(active: boolean, next: number) {
  const [, refresh] = useReducer((tick: number) => tick + 1, 0);
  useEffect(() => {
    if (!active || !Number.isFinite(next)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      if (!document.hidden)
        timer = setTimeout(refresh, Math.max(0, next - Date.now()));
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [active, next]);
}

type WindowEntry = ResetAccount["rows"][number];

export function ResetTime({
  entry,
  language,
  className,
}: {
  entry: WindowEntry;
  language: Language;
  className?: string;
}) {
  const {
    quota,
    reset: { at, duration, label },
  } = entry;
  if (at === null)
    return (
      <span className={className} data-quota-reset={quota.id}>
        {label}
      </span>
    );
  const date = dateFormat(language, localeDateTime).format(at);
  return (
    <time
      className={className}
      data-quota-reset={quota.id}
      dateTime={quota.resetAt!}
      title={date}
      aria-label={`${label} · ${date}`}
    >
      {duration ?? label}
    </time>
  );
}

export function WorkbenchResetRows({
  agentName,
  usageLabel,
  groups,
  primary,
  quota,
  accountLabel,
  language,
  display,
  now,
}: {
  agentName: string;
  usageLabel?: string;
  groups: ResetAccount[];
  primary?: WindowEntry;
  quota?: Quota;
  accountLabel?: string;
  language: Language;
  display: QuotaDisplay;
  now: number;
}) {
  const t = useT();
  const primaryGroup =
    primary && groups.find((group) => group.rows.includes(primary));
  const groupLabel = (group: ResetAccount) =>
    group.label ||
    (groups.length > 1
      ? t("Account {{id}}", { id: groups.indexOf(group) + 1 })
      : "");
  const account = primaryGroup
    ? groupLabel(primaryGroup)
    : quota && accountLabel;
  const orderedGroups = primaryGroup
    ? [primaryGroup, ...groups.filter((group) => group !== primaryGroup)]
    : groups;
  const resetStatus = primary && !primary.reset.duration;
  const hasIdentity = usageLabel || quota || resetStatus;
  if (!hasIdentity && !groups.length) return null;
  return (
    <small className="hud-workbench-details">
      {hasIdentity && (
        <span className="hud-workbench-identity">
          {usageLabel && <span>{usageLabel}</span>}
          {quota && <span title={quota.name}>{quotaShortName(quota)}</span>}
          {account && account !== agentName && (
            <span className="hud-workbench-account">{account}</span>
          )}
          {resetStatus && <ResetTime entry={primary} language={language} />}
        </span>
      )}
      {orderedGroups.map((group) => {
        const entries = group.rows.filter((row) => row !== primary);
        if (!entries.length) return null;
        const name = group !== primaryGroup && groupLabel(group);
        return (
          <span key={group.key} className="hud-workbench-detail-group">
            {entries.map((entry, i) => {
              const { quota: row, reset } = entry;
              const hasValue =
                row.usedPercent != null &&
                (reset.at === null || reset.at > now);
              return (
                <span key={row.id} className="hud-workbench-detail-window">
                  {i === 0 && name && (
                    <span className="hud-workbench-account">{name} · </span>
                  )}
                  <span title={row.name}>{quotaShortName(row)}</span>
                  {hasValue && (
                    <> {quotaPercentLabel(row.usedPercent, display)}</>
                  )}
                  {" · "}
                  <ResetTime entry={entry} language={language} />
                </span>
              );
            })}
          </span>
        );
      })}
    </small>
  );
}
