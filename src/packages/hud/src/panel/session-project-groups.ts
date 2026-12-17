import type { Session, SessionsResponse } from "@agent-hud/protocol";
import { cleanProjectPath, projectKey, projectName } from "../project-path.ts";

type Group = {
  key: string;
  label: string;
  path: string;
  count: number;
  registeredAt?: number;
  registeredSource?: string;
  globalPins?: number;
  sessions: Session[];
};

/** Older clients may only report an event timestamp. */
export function sessionActivityTime(session: Session): number {
  const messageTime = Date.parse(session.lastMessageAt ?? "");
  if (Number.isFinite(messageTime)) return messageTime;
  const eventTime = Date.parse(session.updatedAt ?? "");
  return Number.isFinite(eventTime) ? eventTime : 0;
}

function byKey(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function byLastMessage(a: Session, b: Session) {
  return (
    sessionActivityTime(b) - sessionActivityTime(a) ||
    byKey(a.source, b.source) ||
    byKey(a.id, b.id)
  );
}

export function sessionProjectGroups(
  rows: readonly Session[],
  unassigned: string,
  counts: Record<string, number> = {},
  labels: Record<string, string> = {},
  originalKey?: (masked: string) => string | undefined,
  pinnedProjects: readonly string[] = [],
  catalog: SessionsResponse["projectCatalog"] = [],
) {
  const totals = new Map<string, number>();
  for (const [id, count] of Object.entries(counts)) {
    const key = projectKey(id);
    totals.set(key, count + (totals.get(key) ?? 0));
  }
  const unique = new Map<string, Session>();
  for (const session of rows) {
    const identity = JSON.stringify([session.source, session.id]);
    const previous = unique.get(identity);
    if (
      !previous ||
      sessionActivityTime(session) > sessionActivityTime(previous)
    ) {
      unique.set(identity, session);
    }
  }
  const groups = new Map<string, Group>();
  for (const session of unique.values()) {
    const id = session.projectless
      ? "unassigned"
      : session.project || session.cwd || "unassigned";
    const key = projectKey(id);
    let group = groups.get(key);
    if (!group) {
      const path = cleanProjectPath(id);
      group = {
        key,
        path,
        label:
          key === "unassigned"
            ? unassigned
            : (Object.hasOwn(labels, id) && labels[id]) ||
              session.desktopProject?.projectLabel ||
              session.projectLabel ||
              projectName(path) ||
              path,
        count: 0,
        sessions: [],
      };
      groups.set(key, group);
    }
    group.sessions.push(session);
    group.count = Math.max(group.sessions.length, totals.get(key) ?? 0);
  }
  for (const { root, label, source, updatedAtMs } of catalog) {
    if (!root) continue;
    const key = projectKey(root);
    const existing = groups.get(key);
    if (existing) {
      // The original root, not its normalized grouping key, is sent on creation.
      existing.path = cleanProjectPath(root);
      existing.registeredSource = source;
      if (label) existing.label = label;
    } else if (!totals.get(key)) {
      groups.set(key, {
        key,
        path: cleanProjectPath(root),
        label: label || projectName(root) || root,
        registeredAt: Number.isFinite(updatedAtMs) ? updatedAtMs : 0,
        registeredSource: source,
        count: 0,
        sessions: [],
      });
    }
  }
  const time = (g: Group) =>
    g.sessions.length
      ? sessionActivityTime(g.sessions[0])
      : (g.registeredAt ?? 0);
  // Two repositories can share a folder name. Show their parent paths when
  // needed so their headers can be told apart without expanding either.
  const names = new Set<string>(),
    repeated = new Set<string>();
  for (const { label } of groups.values()) {
    if (names.has(label)) repeated.add(label);
    names.add(label);
  }
  for (const group of groups.values()) {
    group.sessions.sort(byLastMessage);
    if (repeated.has(group.label) && group.path !== "unassigned")
      group.label = group.path;
  }
  // Match the index order even when the first paint uses a snapshot.
  const rank = new Map(pinnedProjects.map((key, i) => [key, i]));
  const priority = (g: Group) =>
    rank.get(originalKey?.(g.key) ?? g.key) ?? rank.size;
  return [...groups.values()].sort(
    (a, b) =>
      priority(a) - priority(b) ||
      time(b) - time(a) ||
      byKey(originalKey?.(a.key) ?? a.key, originalKey?.(b.key) ?? b.key),
  );
}
