import { ProjectLimit } from "./ProjectLimit";
import { PinGroup } from "./PinGroup";
import { ProjectPin } from "./ProjectPin";
import {
  GlobalPinLink,
  PinnedSessions,
  type SessionRow,
} from "./PinnedSessions";
import { sessionKey, type useSessionPins } from "./session-pins";
import { projectSessionPage, separateGlobalPins } from "./session-project-page";
import {
  setSessionFind,
  toggleResultGroup,
  useSessionFind,
} from "./session-find";
import { ChevronDown, ChevronRight, ChevronUp, Folder } from "lucide-react";
import type { Session, SessionsResponse, Snapshot } from "@agent-hud/protocol";
import { useT } from "@agent-hud/ui/format-context";
import { sessionProjectGroups } from "./session-project-groups";
import { ProjectAgents } from "./ProjectAgents";
import { ProjectActivity, projectActivityIndex } from "./SessionRead";
import { useProjectRead } from "./ProjectRead";
import { projectAgentIndex } from "./project-agents";
import type { Logo } from "./theme";
import {
  defaultView,
  updateProjectView,
  type ProjectPreferences,
} from "./session-project-preferences";

export function ProjectSessionList({
  snapshot,
  rows,
  counts,
  catalog,
  activity,
  projectSources,
  Logo,
  light,
  labels,
  partial,
  preferences,
  filtering,
  managed,
  pictureKey,
  row,
  pins,
  localPins,
  pinnedProjects,
}: {
  snapshot: Snapshot;
  rows: Session[];
  counts?: Record<string, number>;
  catalog?: SessionsResponse["projectCatalog"];
  activity?: Record<string, { running: number; unread: number }>;
  projectSources?: Record<string, Record<string, number>>;
  Logo: Logo;
  light: boolean;
  labels?: Record<string, string>;
  partial: boolean;
  preferences: ProjectPreferences;
  filtering: boolean;
  managed: boolean;
  pictureKey?: (masked: string) => string | undefined;
  row: SessionRow;
  pins: ReturnType<typeof useSessionPins>;
  localPins: ReturnType<typeof useSessionPins>;
  pinnedProjects: readonly string[];
}) {
  const t = useT();
  const { folds, focus, locate } = useSessionFind(managed);
  const allGroups = sessionProjectGroups(
    rows,
    t("Unassigned"),
    counts,
    labels,
    pictureKey,
    pinnedProjects,
    catalog,
  );
  const agents = projectAgentIndex(allGroups, projectSources);
  const activityByKey = projectActivityIndex(activity);
  const read = useProjectRead(managed && !pictureKey, snapshot);
  const { groups, pinned } = separateGlobalPins(allGroups, pins);
  const localRank = new Map(localPins.map((p, i) => [sessionKey(p), i]));
  const projectPins = new Set(pinnedProjects);
  const visible = groups.filter(
    (g) =>
      g.sessions.length > 0 ||
      !!g.registeredSource ||
      (managed && g.count === 0 && (counts || !partial)),
  );
  // sessionProjectGroups already sorted the pinned projects by pin time.
  const boundary = visible.findIndex(
    (g) => !projectPins.has(pictureKey?.(g.key) ?? g.key),
  );
  const split = boundary < 0 ? visible.length : boundary;
  const project = (group: (typeof groups)[number]) => {
    const id = pictureKey?.(group.key) ?? group.key;
    const projectPinned = projectPins.has(id);
    const countsForGroup = activityByKey.get(group.key);
    const view = preferences.get(id) ?? defaultView;
    const onlyPins = !group.sessions.length;
    const target =
      locate && !pictureKey
        ? group.sessions.find(
            (s) => s.source === locate.source && s.id === locate.id,
          )
        : undefined;
    const collapsed = filtering
      ? folds.collapsed !== folds.except.has(group.key)
      : view.collapsed;
    const open = !onlyPins && (!collapsed || !!target);
    const toggle = () => {
      if (target) setSessionFind({});
      if (!filtering) return updateProjectView(group.key, { collapsed: open });
      toggleResultGroup(group.key);
    };
    const { rows, more } = projectSessionPage(
      group,
      localRank,
      managed && !filtering
        ? target
          ? { ...view, collapsed: false }
          : view
        : undefined,
    );
    const moreLabel = t("Show {{number}} more", { number: more });
    const fewerLabel = t("Back to {{number}} sessions", {
      number: view.limit,
    });
    const count = t("{{count}} sessions", {
      count: group.count + (group.globalPins ?? 0),
    });
    return (
      <div
        className="hud-session-project"
        data-project={group.key}
        data-empty={
          group.registeredSource && !group.sessions.length && !group.globalPins
            ? true
            : undefined
        }
        data-pinned={projectPinned || undefined}
        key={group.key}
      >
        <div className="hud-project-controls" {...read.context(group.key)}>
          <button
            type="button"
            className="hud-session-project-heading"
            aria-expanded={onlyPins ? undefined : open}
            aria-haspopup="menu"
            title={group.path === "unassigned" ? group.label : group.path}
            onClick={
              onlyPins
                ? () => read.compose(group, group.registeredSource)
                : toggle
            }
          >
            {onlyPins ? null : open ? (
              <ChevronDown size={13} />
            ) : (
              <ChevronRight size={13} />
            )}
            <Folder size={14} className="hud-folder-icon" aria-hidden />
            <span className="hud-project-name">{group.label}</span>
            <span className="hud-project-count">
              {partial && !counts && "≥ "}
              {count}
            </span>
            <ProjectActivity counts={countsForGroup} />
          </button>
          {read.actions(
            group,
            countsForGroup?.unread ?? 0,
            focus?.source ??
              group.registeredSource ??
              group.sessions[0]?.source,
          )}
          {group.globalPins && (
            <GlobalPinLink
              group={group}
              count={group.globalPins}
              filtering={filtering}
            />
          )}
          {open && managed && !filtering && group.count > view.limit && (
            <div className="hud-project-paging">
              {more > 0 && (
                <button
                  type="button"
                  className="hud-session-list-action hud-project-more"
                  title={moreLabel}
                  aria-label={group.label + " · " + moreLabel}
                  onClick={() =>
                    updateProjectView(group.key, {
                      extra: view.extra + more,
                    })
                  }
                >
                  <ChevronDown size={14} aria-hidden />
                </button>
              )}
              {view.extra > 0 && (
                <button
                  type="button"
                  className="hud-session-list-action hud-project-less"
                  title={fewerLabel}
                  aria-label={group.label + " · " + fewerLabel}
                  onClick={() => updateProjectView(group.key, { extra: 0 })}
                >
                  <ChevronUp size={14} aria-hidden />
                </button>
              )}
            </div>
          )}
          {managed && (
            <ProjectAgents
              project={group}
              agents={agents.get(group.key)}
              Logo={Logo}
              light={light}
            />
          )}
          {managed && !filtering && open && (
            <ProjectLimit project={group} limit={view.limit} />
          )}
          {managed && (
            <ProjectPin id={id} label={group.label} active={projectPinned} />
          )}
        </div>
        {open && rows.map((s) => row(s))}
        {open && target && !rows.includes(target) && row(target)}
      </div>
    );
  };
  const globalPins = (
    <PinnedSessions
      row={row}
      pins={pins}
      items={pinned}
      filtering={filtering}
    />
  );
  const pinnedRows = visible.slice(0, split).map(project);
  return (
    <>
      {pinned.length > 0 && visible.length > 0 ? (
        <PinGroup part="globalPins">{globalPins}</PinGroup>
      ) : (
        globalPins
      )}
      {split > 0 && split < visible.length ? (
        <PinGroup part="pinnedProjects">{pinnedRows}</PinGroup>
      ) : (
        pinnedRows
      )}
      {visible.slice(split).map(project)}
    </>
  );
}
