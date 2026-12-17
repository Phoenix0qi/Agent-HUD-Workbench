// The quota history and the plan value in the hover panel: shown only once a
// layout names them, and what their agents and hidden models leave out.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Snapshot } from "@agent-hud/protocol";
import {
  accountQueryRevision,
  addedSectionShown,
  agentShown,
  historyWindowShown,
  withAddedSection,
} from "../src/panel/added-sections.ts";

test("fresh quota samples and plan changes refresh the account panels without a token event", () => {
  const quota = {
    id: "weekly",
    usedPercent: 20,
    observedAt: "2026-12-02T10:01:00Z",
  };
  const account = { id: "codex:one", plan: "pro" };
  const snapshot = {
    statisticsRevision: 1,
    quotas: [quota] as Snapshot["quotas"],
    accounts: [account] as Snapshot["accounts"],
  };
  const original = accountQueryRevision(snapshot);
  const fresh = {
    ...quota,
    usedPercent: 63,
    observedAt: "2026-12-02T10:01:30Z",
  };
  assert.notEqual(
    accountQueryRevision({
      ...snapshot,
      quotas: [fresh] as Snapshot["quotas"],
    }),
    original,
  );
  assert.notEqual(
    accountQueryRevision({
      ...snapshot,
      accounts: [{ ...account, plan: "plus" }] as Snapshot["accounts"],
    }),
    original,
  );
  assert.equal(accountQueryRevision({ ...snapshot }), original);
});

test("an added section shows only once the layout names it and does not hide it", () => {
  assert.equal(addedSectionShown({}, "quotaHistory"), false);
  assert.equal(
    addedSectionShown({ hiddenSections: ["sessions"] }, "quotaHistory"),
    false,
    "a layout saved before it",
  );
  assert.equal(
    addedSectionShown({ sections: ["blocks", "quotaHistory"] }, "quotaHistory"),
    true,
  );
  assert.equal(
    addedSectionShown(
      { sections: ["quotaHistory"], hiddenSections: ["quotaHistory"] },
      "quotaHistory",
    ),
    false,
  );
});

test("showing one added section names every section and keeps the other hidden", () => {
  const order = ["blocks", "tokens", "sessions", "quotaHistory", "planValue"];
  const shown = withAddedSection(
    { hiddenSections: ["sessions"], countdown: false },
    order,
    "planValue",
    true,
  );
  assert.deepEqual(shown.sections, order);
  assert.deepEqual(shown.hiddenSections, ["sessions", "quotaHistory"]);
  assert.equal(shown.countdown, false, "the rest of the layout stays");
  assert.equal(addedSectionShown(shown, "planValue"), true);
  const hidden = withAddedSection(shown, order, "planValue", false);
  assert.equal(addedSectionShown(hidden, "planValue"), false);
});

test("the layout's agents and hidden models choose the windows and plans", () => {
  assert.equal(agentShown("codex", {}), true);
  assert.equal(agentShown("codex", { agents: ["claude"] }), false);
  assert.equal(
    agentShown("codex", { agents: ["claude"] }, "codex"),
    true,
    "an agent's own panel shows that agent",
  );
  const opus = "claude-model:claude-opus-4-5";
  const sonnet = "claude-model:claude-sonnet-4-5";
  const layout = { hiddenModels: [opus] };
  assert.equal(
    historyWindowShown({ vendor: "claude", models: [opus] }, layout),
    false,
    "every model spending it is hidden",
  );
  assert.equal(
    historyWindowShown({ vendor: "claude", models: [opus, sonnet] }, layout),
    true,
  );
  assert.equal(
    historyWindowShown({ vendor: "cursor", models: [] }, layout),
    true,
    "no recorded call spends it, so no model hides it",
  );
});
