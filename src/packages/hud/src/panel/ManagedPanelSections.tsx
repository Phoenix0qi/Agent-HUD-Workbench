import { BelowSessions } from "./WorkbenchSections";
import { useWorkbench } from "./workbench-layout";
import type { ReactNode } from "react";

/** Keep the session list on screen even when the rest of this display's
 * layout contains many quotas or charts. Content before and after it stays
 * in its configured order and each area keeps its own scroll position. */
export function ManagedPanelSections({
  entries,
}: {
  entries: { key: string; content: ReactNode }[];
}) {
  const { sizes } = useWorkbench();
  const at = entries.findIndex((entry) => entry.key === "sessions");
  if (at < 0) return null;
  const before = entries.slice(0, at);
  const after = entries.slice(at + 1);
  return (
    <div
      className="hud-managed-sections"
      data-only-list={entries.length === 1 || undefined}
      data-has-after={after.length > 0}
    >
      {before.length > 0 && (
        <div className="hud-managed-before">
          {before.map((entry) => entry.content)}
        </div>
      )}
      <div
        className="hud-managed-session-slot"
        data-sized={sizes.sessions ? true : undefined}
        style={
          sizes.sessions
            ? {
                height: `min(${sizes.sessions}px, max(85px, var(--hud-available, var(--hud-list-budget)) - 110px))`,
              }
            : undefined
        }
      >
        {entries[at].content}
      </div>
      <BelowSessions entries={after} />
    </div>
  );
}
