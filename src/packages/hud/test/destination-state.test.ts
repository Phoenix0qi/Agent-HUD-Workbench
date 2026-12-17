import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mergeDestinations,
  replyDestination,
} from "../src/panel/destination-state.ts";

const offer = (client: string, ...folders: string[]) => ({
  client,
  folders,
  withoutFolder: true,
});

test("a partial catalog retains prior folders only for still-enabled clients", () => {
  const known = {
    sessions: [],
    starts: [offer("codex", "A", "B"), offer("claude", "C")],
  };
  const partial = {
    sessions: [],
    catalogPending: true,
    starts: [offer("codex", "B", "D")],
  };
  const merged = mergeDestinations(known, partial);
  assert.deepEqual(merged.starts, [offer("codex", "A", "B", "D")]);
  assert.deepEqual(known.starts[0].folders, ["A", "B"]);
  assert.equal(mergeDestinations(undefined, partial), partial);
  const confirmed = { sessions: [], starts: [offer("codex", "D")] };
  assert.equal(mergeDestinations(merged, confirmed), confirmed);
  const demo = { ...partial, demo: true, starts: [] };
  assert.equal(mergeDestinations(merged, demo), demo);
});

const busy =
  "Agent HUD is busy. Please retry once the current operation finishes.";
const session = {
  id: "active",
  client: "codex",
  state: "running" as const,
  reachable: true,
  title: null,
  folder: null,
  startFolder: null,
  steerable: true,
  queueable: true,
  updatedAt: "",
  reason: "",
};
const selected = { sessions: [session], starts: [] };

test("an existing address stays sendable on a busy read while native submission verifies it", () => {
  for (const targets of [undefined, selected]) {
    assert.equal(
      replyDestination(targets, busy, "codex", "active").eligible,
      true,
    );
    assert.equal(replyDestination(targets, busy, "codex", "").eligible, false);
    assert.equal(replyDestination(targets, busy, "", "active").eligible, false);
    assert.equal(
      replyDestination(targets, "offline", "codex", "active").eligible,
      false,
    );
  }
  assert.equal(
    replyDestination(undefined, "", "codex", "active").eligible,
    false,
  );
  assert.equal(
    replyDestination(selected, busy, "codex", "active").row,
    session,
  );
});

test("busy cannot override a negative, mismatched or demo recipient check", () => {
  for (const error of ["", busy]) {
    for (const targets of [
      { ...selected, demo: true },
      { ...selected, sessions: [] },
      { ...selected, sessions: [{ ...session, reachable: false }] },
    ])
      assert.equal(
        replyDestination(targets, error, "codex", "active").eligible,
        false,
      );
    assert.equal(
      replyDestination(selected, error, "claude", "active").eligible,
      false,
    );
    assert.equal(
      replyDestination(selected, error, "codex", "other").eligible,
      false,
    );
  }
});
