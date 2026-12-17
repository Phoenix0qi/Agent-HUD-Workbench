import type {
  PlanValueResponse,
  QuotaHistoryResponse,
  Session,
  SessionsResponse,
} from "@agent-hud/protocol";
import { projectKey } from "@agent-hud/hud/project-path";

/** The panel's requests that a picture waits for: the token chart's
 * statistics, the sessions list, the quota history and the plan value. */
export type PanelQuery =
  "statistics" | "sessions" | "quota_history" | "plan_value";

/** How long, from the picture page's start, its panel requests may take. The
 * host gives up on the whole picture after 25 s, and WebKit's own picture may
 * take up to 15 s of that. While the Mac was busy, one statistics read took
 * 15 s (2026-11-05), and panel pictures timed out although the panel had
 * drawn. What has not come by then is drawn as the panel shows it while
 * loading, and named in the picture's `loading`. */
export const QUERY_DEADLINE_MS = 8_000;

/** Which section of the panel each request fills, as get_hud names them. */
const SECTION: Record<PanelQuery, string> = {
  statistics: "tokens",
  sessions: "sessions",
  quota_history: "quotaHistory",
  plan_value: "planValue",
};

/** The snapshot and its subsequent indexed answer share one set of aliases.
 * Real keys stay outside the rendered tree, for looking up display preferences. */
export class PictureProjects {
  private masks = new Map<string, string>();
  private keys = new Map<string, string>();

  mask(id: string) {
    const key = projectKey(id);
    if (key === "unassigned") return null;
    const known = this.masks.get(key);
    if (known) return known;
    const masked = `Project ${this.masks.size + 1}`;
    this.masks.set(key, masked);
    this.keys.set(masked, key);
    return masked;
  }

  originalKey(masked: string) {
    return masked === "unassigned" ? masked : this.keys.get(masked);
  }
}

export function pictureSessions(
  rows: Session[],
  counts?: Record<string, number>,
  projects = new PictureProjects(),
) {
  const projectCounts: Record<string, number> = {};
  const items = rows.map((row, index) => {
    const id = row.projectless
      ? "unassigned"
      : row.project || row.cwd || "unassigned";
    return {
      ...row,
      cwd: null,
      titleHint: undefined,
      project: projects.mask(id),
      projectLabel: undefined,
      desktopProject: undefined,
      logPath: null,
      title: `Session ${index + 1}`,
    };
  });
  for (const [id, count] of Object.entries(counts ?? {})) {
    const masked = projects.mask(id) ?? "unassigned";
    projectCounts[masked] = (projectCounts[masked] ?? 0) + count;
  }
  return { items, projectCounts: counts ? projectCounts : undefined };
}

/** An answer as a picture shows it: sessions without their titles and
 * folders, accounts without their names. */
export function maskedAnswer(
  method: PanelQuery,
  value: unknown,
  projects?: PictureProjects,
): unknown {
  if (method === "sessions") {
    const response = value as SessionsResponse;
    const masks = projects ?? new PictureProjects();
    const rows = pictureSessions(response.items, response.projectCounts, masks);
    const activity: NonNullable<SessionsResponse["projectActivity"]> = {};
    for (const [id, value] of Object.entries(response.projectActivity ?? {})) {
      const key = masks.mask(id) ?? "unassigned";
      const entry = (activity[key] ??= { running: 0, unread: 0 });
      entry.running += value.running;
      entry.unread += value.unread;
    }
    return {
      ...response,
      ...rows,
      projectActivity: response.projectActivity && activity,
      projectSources: undefined,
      projectCatalog: undefined,
      projectLabels: {},
      projects: [],
    };
  }
  if (method === "quota_history") {
    const response = value as QuotaHistoryResponse;
    const accounts = [
      ...new Set(response.windows.map((window) => window.accountId ?? "")),
    ];
    return {
      ...response,
      windows: response.windows.map((window) => ({
        ...window,
        account: window.account
          ? `Account ${accounts.indexOf(window.accountId ?? "") + 1}`
          : window.account,
      })),
    };
  }
  if (method === "plan_value") {
    const response = value as PlanValueResponse;
    return {
      ...response,
      accounts: response.accounts.map((account, index) => ({
        ...account,
        name: `Account ${index + 1}`,
      })),
    };
  }
  return value;
}

export class PictureQueries {
  private open = new Map<Promise<unknown>, PanelQuery>();

  track<T>(method: PanelQuery, promise: Promise<T>): Promise<T> {
    this.open.set(promise, method);
    void promise.then(
      () => this.open.delete(promise),
      () => this.open.delete(promise),
    );
    return promise;
  }

  /** Waits up to `waitMs` for the requests asked so far, and returns the
   * sections whose answers had not come by then. */
  async settle(waitMs: number): Promise<string[]> {
    const asked = [...this.open.keys()];
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.allSettled(asked),
      new Promise(
        (resolve) => (timer = setTimeout(resolve, Math.max(0, waitMs))),
      ),
    ]);
    clearTimeout(timer);
    const late = asked.filter((promise) => this.open.has(promise));
    return [
      ...new Set(late.map((promise) => SECTION[this.open.get(promise)!])),
    ];
  }
}
