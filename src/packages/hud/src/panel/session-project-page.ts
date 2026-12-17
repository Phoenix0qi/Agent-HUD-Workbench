import type { Session } from "@agent-hud/protocol";
import { localFirst, sessionKey, type SessionPin } from "./session-pins.ts";
import type { sessionProjectGroups } from "./session-project-groups.ts";
import {
  PROJECT_PAGE_SIZE,
  type ProjectView,
} from "./session-project-preferences.ts";

type Group = ReturnType<typeof sessionProjectGroups>[number];

// Global pins have their own section, even if also pinned in a project.
export function separateGlobalPins(all: Group[], pins: readonly SessionPin[]) {
  const pinned: { session: Session; project: string; key: string }[] = [];
  if (!pins.length) return { groups: all, pinned };
  const keys = new Set(pins.map(sessionKey));
  const groups = all.map((group) => {
    const sessions = group.sessions.filter((session) => {
      if (!keys.has(sessionKey(session))) return true;
      pinned.push({ session, project: group.label, key: group.key });
      return false;
    });
    const removed = group.sessions.length - sessions.length;
    return removed
      ? {
          ...group,
          sessions,
          globalPins: removed,
          count: group.count - removed,
        }
      : group;
  });
  return { groups, pinned };
}

// The index supplies every pin plus a page of ordinary sessions. Apply the
// preview size after ordering so a local pin takes one of the visible slots.
export function projectSessionPage(
  group: Group,
  localRank: ReadonlyMap<string, number>,
  view?: ProjectView,
) {
  if (view?.collapsed) return { rows: [], more: 0 };
  const { pinned, others } = localFirst(group.sessions, localRank);
  const rows = [...pinned, ...others];
  if (!view) return { rows, more: 0 };
  const visible = view.limit + view.extra;
  return {
    rows: rows.slice(0, visible),
    more: Math.max(0, Math.min(PROJECT_PAGE_SIZE, group.count - visible)),
  };
}
