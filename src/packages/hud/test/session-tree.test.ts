import assert from "node:assert/strict";
import test from "node:test";
import type { Session } from "@agent-hud/protocol";
import { directChildren } from "../src/panel/session-tree.ts";
import {
  openInlineSession,
  getInlineSessionSelection,
  closeInlineSession,
} from "../src/panel/inline-session-state.ts";

const row = (id: string, parentId: string | null = null, source = "codex") =>
  ({ id, source, parentId, title: "same label", tokens: 42 }) as Session;

test("children use provider and parent, reject stale pages, cycles and duplicates", () => {
  const root = row("first"),
    branch = row("second", "first"),
    leaf = row("third", "second");
  assert.deepEqual(directChildren([], [root, leaf]), []);
  assert.deepEqual(
    directChildren(
      [root, branch],
      [
        branch,
        row("first", "second"),
        row("a", "second", "claude"),
        row("wrong", "first"),
        leaf,
        leaf,
      ],
    ),
    [leaf],
  );
});
test("child selection has a return path and normal selection clears it", () => {
  const root = row("first"),
    branch = row("second", "first"),
    leaf = row("third", "second");
  openInlineSession(leaf, undefined, [root, branch]);
  const s = getInlineSessionSelection();
  assert.ok(s?.kind === "session" && s.ancestors?.length === 2);
  assert.equal(s.ancestors[1].id, branch.id);
  openInlineSession(s.ancestors[0], undefined, []);
  const next = getInlineSessionSelection();
  assert.ok(next?.kind === "session" && next.id === root.id && !next.ancestors);
  closeInlineSession();
});
