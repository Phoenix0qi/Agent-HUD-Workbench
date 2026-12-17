import type { Session } from "@agent-hud/protocol";

export type SessionLocation = Partial<
  Pick<
    Session,
    "project" | "cwd" | "projectLabel" | "projectless" | "desktopProject"
  >
>;

// A client can move a conversation without touching its last event or cwd.
// Copy all fields together so an old label cannot survive a move or removal.
export function sessionLocation(row?: SessionLocation) {
  return {
    project: row?.project,
    projectLabel: row?.projectLabel,
    projectless: row?.projectless,
    desktopProject: row?.desktopProject,
    cwd: row?.cwd,
  };
}

export function sessionProjectLabel(row: SessionLocation, unassigned: string) {
  return row.projectless
    ? unassigned
    : row.desktopProject?.projectLabel ||
        row.projectLabel ||
        projectName(row.project || row.cwd);
}

/** The assigned project comes first. Preserve the working directory as
 * separate context when it differs, including for projectless sessions. */
export function sessionProjectTitle(row: SessionLocation, unassigned = "") {
  const label = row.projectless
    ? unassigned
    : row.desktopProject?.projectLabel || row.projectLabel;
  const path = row.projectless ? null : row.project;
  const cwd =
    row.cwd &&
    (row.projectless || (path && projectKey(path) !== projectKey(row.cwd)))
      ? "cwd · " + row.cwd
      : path
        ? null
        : row.cwd;
  return [...new Set([label, path, cwd].filter(Boolean))].join("\n");
}

/** A working folder's last part, as a request or a session names its project. */
export function projectName(cwd?: string | null): string | null {
  if (!cwd) return null;
  const trimmed = cwd.replace(/[\\/]+$/, "");
  const name = trimmed.split(/[\\/]/).pop();
  return name && name.length > 0 ? name : null;
}

/** A path with the home folder written as ~. */
export function shortenHomePath(path?: string | null): string | null {
  if (!path) return null;
  return path.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
}

export function cleanProjectPath(id: string) {
  return id.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
}

export function projectKey(id: string) {
  const path = cleanProjectPath(id);
  const unc = /^[\\/]{2}/.test(path);
  if (unc || /^[a-z]:[\\/]/i.test(path)) {
    const parts = path.split(/[\\/]+/).filter(Boolean);
    return (unc ? "//" : "") + parts.join("/").toLowerCase();
  }
  return path;
}
