import { X } from "lucide-react";
import { useT } from "@agent-hud/ui/format-context";
import { clientDisplayName } from "../IslandNews";
import { setSessionFind, useSessionFind } from "./session-find";
import type { ProjectAgentsIndex } from "./project-agents";
import type { Logo } from "./theme";
import "./project-agents.css";

export function ProjectAgents({
  project,
  agents,
  Logo,
  light,
}: {
  project: { key: string; label: string };
  agents?: ProjectAgentsIndex;
  Logo: Logo;
  light: boolean;
}) {
  const t = useT();
  const { focus } = useSessionFind(true);
  if (!agents?.counts.size) return null;
  const { key, label } = project;
  const entries = [...agents.counts].sort(
    ([a, n], [b, m]) => m - n || a.localeCompare(b),
  );
  return (
    <div
      className="hud-project-agents"
      role="group"
      aria-label={label + " · " + t("Filter by agent")}
    >
      {entries.map(([source, count]) => {
        const active = focus?.key === key && focus.source === source;
        const action = active ? t("Clear filter") : t("Filter by agent");
        const title = [
          action,
          label,
          clientDisplayName(source),
          t("{{count}} sessions", { count }),
        ].join(" · ");
        return (
          <button
            type="button"
            key={source}
            title={title}
            aria-label={title}
            aria-pressed={active}
            data-source={source}
            onClick={() =>
              setSessionFind({
                focus: active
                  ? null
                  : { key, label, source, projects: agents.projects },
              })
            }
          >
            <Logo source={source} size={14} light={light} />
          </button>
        );
      })}
    </div>
  );
}

/** Remains accessible even when another filter leaves zero matching rows. */
export function ProjectFocus() {
  const { focus } = useSessionFind(true);
  const t = useT();
  if (!focus) return null;
  const text = focus.label + " · " + clientDisplayName(focus.source);
  const action = t("Clear filter") + " · " + text;
  return (
    <div className="hud-project-focus">
      <button
        type="button"
        title={action}
        aria-label={action}
        onClick={() => setSessionFind({ focus: null })}
      >
        <span>{text}</span>
        <X size={13} aria-hidden />
      </button>
    </div>
  );
}
