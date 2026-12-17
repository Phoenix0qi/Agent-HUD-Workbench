import type { Session, SessionsResponse } from "@agent-hud/protocol";
import { projectKey } from "../project-path.ts";

export type ProjectAgentsIndex = {
  projects: string[];
  counts: Map<string, number>;
};

/** Aggregate source badges over Windows path aliases. Retain the original
 * ids to send as exact project filters, including paths outside the preview. */
export function projectAgentIndex(
  groups: readonly { key: string; sessions: Session[] }[],
  projectSources?: SessionsResponse["projectSources"],
) {
  const index = new Map<string, ProjectAgentsIndex>();
  function add(id: string, source: string, count: number) {
    const key = projectKey(id);
    const entry = index.get(key) ?? {
      projects: [] as string[],
      counts: new Map<string, number>(),
    };
    if (!entry.projects.includes(id)) entry.projects.push(id);
    entry.counts.set(source, (entry.counts.get(source) ?? 0) + count);
    index.set(key, entry);
  }
  for (const [id, counts] of Object.entries(projectSources ?? {}))
    for (const [source, count] of Object.entries(counts))
      if (count > 0) add(id, source, count);
  // Snapshots, picture mode and older engines supply just the visible rows.
  for (const group of groups) {
    if (index.has(group.key)) continue;
    for (const row of group.sessions)
      add(
        row.projectless ? "unassigned" : row.project || row.cwd || "unassigned",
        row.source,
        1,
      );
  }
  return index;
}
