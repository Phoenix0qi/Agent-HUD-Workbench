import type { Session } from "@agent-hud/protocol";
import { foldList } from "./session-find";
import { separateGlobalPins } from "./session-project-page";
import { foldProjects } from "./session-project-preferences";
import { sessionProjectGroups } from "./session-project-groups";
export function projectFolders(
  rows: Session[],
  countsByProject: Record<string, number> | undefined,
  pins: Parameters<typeof separateGlobalPins>[1],
  filtering: boolean,
) {
  const foldAll = (collapsed: boolean) => {
    if (!filtering) {
      // The preview query returns every project, including the ones below
      // the viewport. Its totals also include individually pinned sessions.
      const counts = new Map<string, number>();
      const { groups } = separateGlobalPins(
        sessionProjectGroups(rows, "", countsByProject),
        pins,
      );
      for (const group of groups) counts.set(group.key, group.count);
      foldProjects(counts, collapsed);
    }
    foldList(filtering, collapsed);
  };
  return foldAll;
}
