import type { SessionsResponse } from "@agent-hud/protocol";
import { projectKey } from "@agent-hud/hud/project-path";
export function withProjectCatalog<T extends SessionsResponse>(
  page: T | null,
): T | null {
  if (!page?.projectCatalog?.length) return page;
  const projects = page.projects.slice(),
    projectLabels = { ...page.projectLabels };
  const index = new Map(
    projects
      .filter((path): path is string => !!path)
      .map((path) => [projectKey(path), path]),
  );
  for (const { root, label } of page.projectCatalog) {
    const key = projectKey(root);
    const path = index.get(key) ?? root;
    if (!index.has(key)) {
      projects.push(root);
      index.set(key, root);
    }
    if (label) projectLabels[path] = label;
  }
  return { ...page, projects, projectLabels };
}
