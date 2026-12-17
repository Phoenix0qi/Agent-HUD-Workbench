import { test } from "node:test";
import assert from "node:assert/strict";
import {
  maskedAnswer,
  pictureSessions,
  PictureProjects,
  PictureQueries,
} from "../src/lib/picture-queries.ts";
import type { Session } from "@agent-hud/protocol";

test("a picture waits for answers that come in time and names none", async () => {
  const queries = new PictureQueries();
  queries.track("statistics", Promise.resolve({ buckets: [] }));
  queries.track("sessions", Promise.reject(new Error("no index")));
  assert.deepEqual(await queries.settle(1_000), []);
});

test("project headings and counts in a picture preserve grouping and hide real names", () => {
  const response = maskedAnswer("sessions", {
    items: ["private/path", "private/path", "private/other"].map((project) => ({
      project,
      title: "private title",
      titleHint: "private snippet",
      projectLabel: "private project label",
      cwd: "private cwd",
      desktopProject: { projectLabel: "private name" },
    })),
    projects: ["private/path", "private/other"],
    projectLabels: { "private/path": "private name" },
    projectCounts: { "private/path": 28, "private/other": 4 },
    projectSources: { "private/path": { codex: 28 } },
    projectActivity: { "private/path": { running: 4, unread: 5 } },
  }) as { items: { project: string }[]; projectCounts: Record<string, number> };
  assert.ok(!JSON.stringify(response).includes("private"));
  assert.deepEqual(Reflect.get(response, "projectActivity"), {
    "Project 1": { running: 4, unread: 5 },
  });
  assert.deepEqual(
    response.items.map((s) => s.project),
    ["Project 1", "Project 1", "Project 2"],
  );
  assert.deepEqual(response.projectCounts, { "Project 1": 28, "Project 2": 4 });
});

test("a picture stops waiting at its deadline and names the sections still loading", async () => {
  const queries = new PictureQueries();
  queries.track("statistics", new Promise(() => {}));
  queries.track("sessions", Promise.resolve({ items: [] }));
  const started = Date.now();
  assert.deepEqual(await queries.settle(20), ["tokens"]);
  assert.ok(Date.now() - started < 1_000);
});

test("a late complete index keeps screenshot groups linked to the right project preference", () => {
  const projects = new PictureProjects();
  const session = (project: string) => ({ project }) as Session;
  const first = pictureSessions(
    [session("D:/work/busy"), session("D:/work/older")],
    undefined,
    projects,
  );
  assert.deepEqual(
    first.items.map((s) => s.project),
    ["Project 1", "Project 2"],
  );
  const indexed = pictureSessions(
    [
      session("d:/WORK/OLDER/"),
      session("D:/work/new"),
      session("D:/work/busy"),
    ],
    {
      "d:/WORK/OLDER/": 8,
      "D:/work/older": 3,
      "D:/work/new": 2,
      "D:/work/busy": 56,
    },
    projects,
  );
  assert.deepEqual(
    indexed.items.map((s) => s.project),
    ["Project 2", "Project 3", "Project 1"],
  );
  assert.deepEqual(indexed.projectCounts, {
    "Project 1": 56,
    "Project 2": 11,
    "Project 3": 2,
  });
  assert.equal(projects.originalKey("Project 2"), "d:/work/older");
  assert.equal(projects.originalKey("unassigned"), "unassigned");
  assert.ok(!JSON.stringify(indexed).toLowerCase().includes("work/"));
});

test("a deadline already past takes the picture at once", async () => {
  const queries = new PictureQueries();
  queries.track("sessions", new Promise(() => {}));
  assert.deepEqual(await queries.settle(-5_000), ["sessions"]);
});

test("the quota history and the plan value are named while loading and drawn without account names", async () => {
  const queries = new PictureQueries();
  queries.track("quota_history", new Promise(() => {}));
  queries.track("plan_value", new Promise(() => {}));
  assert.deepEqual(await queries.settle(10), ["quotaHistory", "planValue"]);
  const history = maskedAnswer("quota_history", {
    windows: [
      { id: "w1", accountId: "claude:a", account: "a@example.com" },
      { id: "w2", accountId: "claude:b", account: "b@example.com" },
      { id: "w3", accountId: "claude:a", account: "a@example.com" },
    ],
  }) as { windows: { account: string }[] };
  assert.deepEqual(
    history.windows.map((window) => window.account),
    ["Account 1", "Account 2", "Account 1"],
  );
  const value = maskedAnswer("plan_value", {
    accounts: [{ id: "claude:a", name: "a@example.com" }],
  }) as { accounts: { name: string }[] };
  assert.equal(value.accounts[0].name, "Account 1");
});
