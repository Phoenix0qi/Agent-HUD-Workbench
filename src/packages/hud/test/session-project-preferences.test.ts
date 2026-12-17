import assert from "node:assert/strict";
import { test } from "node:test";

test("each project remembers its own preview, expansion and fold on restart", async (t) => {
  const data = new Map<string, string>();
  const storage = {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const path = "../src/panel/session-project-preferences.ts";
  const first = await import(path);
  assert.equal(first.defaultView.limit, 3);
  first.updateProjectView("d:/work/one", { limit: 5, extra: 20 });
  first.updateProjectView("d:/work/two", { limit: 2, collapsed: true });
  assert.deepEqual(first.projectPreviewLimits(first.getProjectPreferences()), {
    "d:/work/one": 25,
    "d:/work/two": 1,
  });

  const prefix = "agenthud.workbench.project-view.";
  data.set(prefix + "broken", "{");
  data.set(prefix + "invalid", '{"limit":-1,"extra":false,"collapsed":"yes"}');
  data.set("other.preference", '{"limit":10}');
  const restart = await import(path + "?restart");
  const get = restart.getProjectPreferences;
  assert.equal(get().has("broken"), false);
  assert.equal(get().has("other.preference"), false);
  assert.deepEqual(get().get("invalid"), first.defaultView);
  assert.deepEqual(get().get("d:/work/two"), {
    limit: 2,
    extra: 0,
    collapsed: true,
  });
  restart.updateProjectView("d:/work/one", { extra: 0 });
  restart.updateProjectView("d:/work/two", { collapsed: false });
  assert.deepEqual(restart.projectPreviewLimits(get()), {
    "d:/work/one": 5,
    "d:/work/two": 2,
  });
  restart.updateProjectView("d:/work/two", { limit: 3 });
  assert.equal(data.has(prefix + "d:/work/two"), false);
  assert.equal(get().get("d:/work/one")?.limit, 5);
});

test("bulk folds preserve pinned-only, hidden, deep and custom previews", async () => {
  const path = "../src/panel/session-project-preferences.ts";
  const prefs = await import(path + "?bulk");
  const groups = new Map([
    ["project", 6],
    ["large", 2000],
    ["unassigned", 2],
    ["paged", 73],
    ["pinOnly", 0],
  ]);
  const get = prefs.getProjectPreferences;
  prefs.updateProjectView("project", { limit: 2 });
  prefs.updateProjectView("hidden", { limit: 5 });
  prefs.updateProjectView("paged", { extra: 40 });
  prefs.foldProjects(groups, true);
  assert.deepEqual(prefs.projectPreviewLimits(get()), {
    project: 1,
    hidden: 5,
    large: 1,
    unassigned: 1,
    paged: 1,
  });
  assert.equal(get().has("pinOnly"), false);
  prefs.foldProjects(groups, false);
  const all = get();
  assert.deepEqual(prefs.projectPreviewLimits(all), {
    project: 6,
    hidden: 5,
    large: 23,
    paged: 43,
  });
  assert.equal(all.get("project")?.limit, 2);
  assert.equal(all.has("unassigned"), false);
  prefs.foldProjects(groups, false);
  assert.equal(get(), all, "a second click does not fetch another page");
  prefs.updateProjectView("project", { extra: 0 });
  assert.equal(prefs.projectPreviewLimits(get()).project, 2);
});
