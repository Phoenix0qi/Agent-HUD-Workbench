import { useSessionFind } from "./session-find";
import type { SessionRow } from "./PinnedSessions";
import { sessionProjectLabel } from "../project-path";
import { useLayoutEffect } from "react";
import { ChevronDown } from "lucide-react";
import type { Session, SessionsResponse } from "@agent-hud/protocol";
import { locale, numberFormat } from "@agent-hud/ui/format";
import { useFormat, useT } from "@agent-hud/ui/format-context";
import { usePanelQuery } from "../PanelContext";
import {
  listedSessionMeter,
  sessionTokenBreakdown,
  sessionTokenKinds,
  syncInlineSessionUsage,
  useInlineSessionSelection,
  validTokenCount,
} from "./inline-session-state";
import "./SessionTokens.css";

const kindLabels = {
  input: "Input",
  output: "Output",
  reasoning: "Reasoning",
  cacheRead: "Cache read",
  cacheWrite: "Cache write",
} as const;
const compact = numberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
});

/** One consistent value in the list, its tooltip, and the open chat. */
export function SessionTokens({
  session,
  expanded = false,
}: {
  session: Partial<Pick<Session, "tokens" | "usage">>;
  expanded?: boolean;
}) {
  const { language } = useFormat();
  const t = useT();
  const total = session.tokens;
  if (!validTokenCount(total)) {
    return expanded ? null : (
      <span className="hud-session-tokens" title={t("Unavailable")}>
        —
      </span>
    );
  }
  const format = numberFormat(locale(language));
  const exact = format.format(total);
  const prefix =
    language === "zh-Hans"
      ? "累计"
      : language === "zh-Hant"
        ? "累計"
        : t("Total");
  const unit = language.startsWith("zh") ? "Token" : t("Tokens");
  const full = `${prefix} ${exact} ${unit}`;
  const usage = sessionTokenBreakdown(session);
  const parts = usage
    ? sessionTokenKinds.map((key) => ({
        key,
        label: t(kindLabels[key]),
        count: format.format(usage[key]),
      }))
    : [];

  if (!expanded) {
    const tooltip = [
      full,
      ...parts.map(({ label, count }) => `${label} · ${count}`),
    ].join("\n");
    return (
      <span className="hud-session-tokens" title={tooltip} aria-label={full}>
        {compact.format(total).replace("K", "k")} tok
      </span>
    );
  }

  const metric = (
    <>
      <span>{prefix}</span> <b>{exact}</b> <span>{unit}</span>
    </>
  );
  if (!parts.length)
    return (
      <div className="hud-chat-tokens">
        <div className="hud-token-total">{metric}</div>
      </div>
    );
  return (
    <details className="hud-chat-tokens">
      <summary className="hud-token-total" title={t("Token usage")}>
        {metric}
        <ChevronDown size={12} aria-hidden />
      </summary>
      {total > 0 && (
        <div className="hud-token-share" aria-hidden="true">
          {parts.map(({ key }) => (
            <span key={key} data-kind={key} style={{ flex: usage![key] }} />
          ))}
        </div>
      )}
      <dl className="hud-token-breakdown">
        {parts.map(({ key, label, count }) => (
          <div key={key} data-kind={key}>
            <dt>{label}</dt>
            <dd>{count}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function SyncSessionUsage({
  revealRow,
  rows,
  rowsRevision,
  snapshotRows = [],
  revision,
  active = true,
}: {
  revealRow?: SessionRow;
  rows: readonly Session[];
  rowsRevision?: number;
  snapshotRows?: readonly Session[];
  revision?: number;
  active?: boolean;
}) {
  const { locate } = useSessionFind(true);
  const t = useT();
  const selected = useInlineSessionSelection();
  const session = selected?.kind === "session" ? selected : null;
  const id = session?.id;
  const source = session?.source;
  const local =
    session &&
    listedSessionMeter(session, rows, snapshotRows, rowsRevision, revision);
  const localRevision =
    local && snapshotRows.includes(local)
      ? revision
      : (rowsRevision ?? revision);
  // A filtered or collapsed project can conceal even the open chat. For old
  // conversations beyond the snapshot, reuse the indexed listing's per-revision
  // cache. A pin guarantees the exact ID is included among substring matches.
  const lookup = usePanelQuery<SessionsResponse>(
    "sessions",
    session
      ? {
          scope: "all",
          rootsOnly: false,
          source: session.source,
          search: session.id,
          limit: 1,
          pinnedSessions: [{ source: session.source, id: session.id }],
        }
      : {},
    revision,
    active && !!session && !local,
  );
  useLayoutEffect(() => {
    if (!active || !id || !source) return;
    if (local) syncInlineSessionUsage([local], localRevision);
    else if (lookup.data)
      syncInlineSessionUsage(lookup.data.items, lookup.data.revision);
  }, [active, id, source, local, localRevision, lookup.data]);
  if (
    !locate ||
    !session ||
    !revealRow ||
    locate.id !== id ||
    locate.source !== source
  )
    return null;
  const matches = (s: Session) => s.id === id && s.source === source;
  if (rows.some(matches)) return null;
  const found = local ?? lookup.data?.items.find(matches);
  // A notification can refer to an older chat outside the saved period.
  // Show it separately without modifying project counts or fabricating a row.
  if (found)
    return (
      <div className="hud-located-outside">
        {revealRow(
          found,
          sessionProjectLabel(found, t("Unassigned")) ?? undefined,
        )}
      </div>
    );
  return (
    <div role="status" className="hud-locate-status">
      {lookup.error || lookup.data
        ? t("Session outside this list. Check the original window.")
        : t("Locating session…")}
    </div>
  );
}
