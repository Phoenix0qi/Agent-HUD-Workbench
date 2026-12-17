import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionStatus } from "../src/lib/session-status.ts";
import type { Session } from "@agent-hud/protocol";
import type { Translate } from "../src/format.ts";

test("stale outcomes cannot displace running, waiting and unknown states", () => {
  const status = (state: string, outcome?: string) =>
    sessionStatus(
      { state, liveFacts: { outcome } } as Session,
      ((s: string) => s) as Translate,
    );
  assert.equal(status("running", "completed"), "Running");
  assert.equal(status("waiting", "failed"), "Awaiting input");
  assert.equal(status("unverified", "interrupted"), "Status unknown");
  assert.equal(status("idle"), "Idle");
  assert.equal(status("idle", "completed"), "Completed");
  assert.equal(status("idle", "interrupted"), "Interrupted");
  assert.equal(status("idle", "failed"), "Failed");
});
