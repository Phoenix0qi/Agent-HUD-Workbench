import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  BillingAccount,
  Provider,
  Quota,
  Snapshot,
} from "@agent-hud/protocol";
import { workbenchReadings } from "../src/workbench-readings.ts";
import {
  oldestReading,
  readingLifetimeMs,
  readingOverdue,
} from "../src/reading-age.ts";
import {
  selectedWorkbenchAgents,
  toggleWorkbenchAgent,
  workbenchAgentOptions,
  workbenchBlockOrder,
} from "../src/workbench-agents.ts";
import {
  configuredVendors,
  defaultHUDConfig,
  meterLabel,
} from "../src/model.ts";

const now = Date.parse("2026-11-25T12:00Z");
const quota = (
  vendor: string,
  usedPercent: number | null,
  extra: Partial<Quota> = {},
): Quota => ({
  vendor,
  id: vendor,
  name: "Weekly",
  account: null,
  usedPercent,
  resetAt: null,
  status: "normal",
  ...extra,
});
const balance = (vendor: string, amount: number): BillingAccount => ({
  vendor,
  id: vendor,
  label: "Balance",
  currency: "USD",
  amount,
  notice: null,
});
const provider = (id: string, tokens: number, enabled = true): Provider =>
  ({
    id,
    name: id,
    detected: true,
    enabled,
    notice: null,
    sessions: 0,
    recent: { tokens, unpricedTokens: 0, costs: {} },
  }) as Provider;
function snapshot(overrides: Partial<Snapshot>): Snapshot {
  return {
    language: "en",
    settings: { language: "en" },
    sessions: [],
    approvals: [],
    quotas: [],
    billing: [],
    accounts: [],
    providers: [],
    ...overrides,
  } as Snapshot;
}

test("show up to four sources, deduplicate their aliases, keep zero balances and zero-percent readings", () => {
  const data = snapshot({
    quotas: [quota("codex", 0), quota("ChatGPT", null), quota("Kimi", 94)],
    billing: [balance("deepseek", 0), balance("Grok", 20)],
    providers: [
      provider("claude-code", 51),
      provider("anthropic", 25),
      provider("Hermes", 17),
    ],
  });
  const result = workbenchReadings(data, {}, now);
  assert.deepEqual(
    result.map(({ key, kind }) => [key, kind]),
    [
      ["openai", "quota"],
      ["claude", "usage"],
      ["hermes", "usage"],
      ["deepseek", "balance"],
    ],
  );
  assert.equal(result[1].kind === "usage" && result[1].tokens, 76);
});

test("expired, stale, hidden and absent readings leave only accurate placeholders", () => {
  const data = snapshot({
    quotas: [
      quota("codex", 80, { resetAt: "2026-11-24T12:00Z" }),
      quota("claude", 99, { status: "stale" }),
    ],
    billing: [balance("deepseek", 85)],
    providers: [
      provider("Hermes", 0),
      provider("claude", 50, false),
      provider("cursor", 100),
    ],
  });
  assert.deepEqual(
    workbenchReadings(
      data,
      { blocks: { "api:deepseek": { hidden: true } } },
      now,
    ).map(({ key, kind }) => [key, kind]),
    [
      ["openai", "missing"],
      ["claude", "missing"],
      ["hermes", "missing"],
      ["deepseek", "missing"],
    ],
  );
});

test("past-due live-account readings retain their timestamp and value until a new reading or reset", () => {
  const stamp = new Date(now - readingLifetimeMs).toISOString();
  const fresh = new Date(now).toISOString();
  const future = new Date(now + readingLifetimeMs).toISOString();
  assert.equal(readingOverdue(stamp, now - 1), false);
  assert.equal(readingOverdue(stamp, now), true);
  for (const value of [undefined, null, "invalid", future])
    assert.equal(readingOverdue(value, now), false);
  assert.equal(
    oldestReading([{ observedAt: fresh }, {}, { observedAt: stamp }]),
    stamp,
  );
  const data = snapshot({
    accounts: [{ id: "me", current: true }] as Snapshot["accounts"],
    quotas: [
      quota("codex", 60, { observedAt: stamp, accountId: "me" }),
      quota("codex", 73, { observedAt: fresh, accountId: "other" }),
    ],
    billing: [{ ...balance("deepseek", 75.52), observedAt: stamp }],
  });
  const readings = workbenchReadings(data, {}, now);
  const [q, , , b] = readings;
  assert.equal(q.kind === "quota" && q.quota.usedPercent, 60);
  assert.equal(q.kind === "quota" && q.quota.status, "stale");
  assert.equal(b.kind === "balance" && b.accounts[0].amount, 75.52);
  assert.equal(b.kind === "balance" && b.accounts[0].stale, true);
  data.quotas = [quota("codex", 42, { observedAt: fresh })];
  data.billing = [{ ...balance("deepseek", 71.94), observedAt: fresh }];
  const [newQuota, , , newBalance] = workbenchReadings(data, {}, now);
  assert.equal(newQuota.kind === "quota" && newQuota.quota.status, "normal");
  assert.equal(
    newBalance.kind === "balance" && newBalance.accounts[0].stale,
    false,
  );
  data.quotas = [quota("codex", 60, { observedAt: stamp, resetAt: fresh })];
  assert.equal(workbenchReadings(data, {}, now)[0].kind, "missing");
});

test("a current account's limiting window wins, falling back to a balance or recent usage as readings disappear", () => {
  const data = snapshot({
    accounts: [{ id: "current", current: true }] as Snapshot["accounts"],
    quotas: [
      quota("Codex", 96, { accountId: "other" }),
      quota("codex", 72, { accountId: "current" }),
    ],
    billing: [balance("codex", 3)],
    providers: [provider("codex", 30)],
  });
  const [first] = workbenchReadings(data, {}, now);
  assert.equal(first.kind === "quota" && first.quota.usedPercent, 72);
  assert.equal(
    workbenchReadings({ ...data, quotas: [] }, {}, now)[0].kind,
    "balance",
  );
  assert.equal(
    workbenchReadings({ ...data, quotas: [], billing: [] }, {}, now)[0].kind,
    "usage",
  );
  assert.deepEqual(
    workbenchReadings(data, { hud: { agents: ["Hermes"] } }, now),
    [{ key: "hermes", source: "hermes", kind: "missing" }],
  );
});

test("existing selections and other filters survive a toggle; providers need no detection or collection to be offered", () => {
  const data = snapshot({
    providers: [provider("cursor", 0, false), provider("codex", 0)],
  });
  const layout = {
    hud: { agents: ["Codex", "Claude Code", "tool-offline"] },
    tokens: { hiddenModels: ["model"] },
  };
  const next = toggleWorkbenchAgent(layout, "cursor");
  assert.deepEqual(selectedWorkbenchAgents(next), [
    "openai",
    "claude",
    "tool-offline",
    "cursor",
  ]);
  assert.deepEqual(next.tokens, layout.tokens);
  assert.equal(data.providers[0].enabled, false);
  const options = workbenchAgentOptions(data, next).map((s) => s.key);
  assert.deepEqual(options, [
    "openai",
    "claude",
    "hermes",
    "deepseek",
    "cursor",
    "tool-offline",
  ]);
  const restored = JSON.parse(JSON.stringify(next));
  assert.deepEqual(
    workbenchReadings(data, restored, now).map((s) => s.key),
    selectedWorkbenchAgents(next),
  );
  assert.deepEqual(
    toggleWorkbenchAgent({ hud: { agents: ["cursor"] } }, "cursor").hud?.agents,
    ["cursor"],
  );
});

test("resting marks follow the same selection as the quota summary even with no readings", () => {
  const data = snapshot({
    quotas: [quota("Claude", 99, { status: "stale" }), quota("Kimi", 0)],
    providers: [provider("cursor", 121)],
  });
  const config = {
    ...defaultHUDConfig,
    workbenchSummary: true,
    panelLayout: { hud: { agents: ["hermes", "anthropic", "Kimi", "Cursor"] } },
  };
  const marks = configuredVendors(data, config);
  assert.deepEqual(
    marks.map((s) => [s.key, meterLabel(s)]),
    [
      ["hermes", "--"],
      ["claude", "--"],
      ["kimi", "0%"],
      ["cursor", "121"],
    ],
  );
  assert.deepEqual(
    workbenchReadings(data, config.panelLayout, now).map((s) => s.kind),
    ["missing", "missing", "quota", "usage"],
  );
});

test("legacy block order ranks all four workbench agents even with no readings", () => {
  const data = snapshot({});
  const panelLayout = {
    order: ["api:deepseek", "codex", "api:codex", "cursor"],
  };
  const expected = ["deepseek", "openai", "claude", "hermes"];
  assert.deepEqual(selectedWorkbenchAgents(panelLayout), expected);
  assert.deepEqual(
    workbenchReadings(data, panelLayout, now).map((r) => r.key),
    expected,
  );
  assert.deepEqual(
    configuredVendors(data, {
      ...defaultHUDConfig,
      workbenchSummary: true,
      panelLayout,
    }).map((r) => r.key),
    expected,
  );
});

test("settings can reorder offline agents, preserve native blocks, and accept later MCP reorders", () => {
  const data = snapshot({
    quotas: [quota("codex", 50)],
    billing: [balance("openai", 0)],
  });
  const panelLayout = {
    order: ["api:deepseek", "custom:clock", "codex", "cursor"],
    hud: { agents: ["Hermes", "Codex", "ChatGPT", "local-agent", "DeepSeek"] },
  };
  assert.deepEqual(selectedWorkbenchAgents(panelLayout), [
    "deepseek",
    "openai",
    "hermes",
    "local-agent",
  ]);
  const expected = ["hermes", "openai", "local-agent", "deepseek"];
  const order = workbenchBlockOrder(data, panelLayout, expected);
  assert.deepEqual(order, [
    "hermes",
    "custom:clock",
    "codex",
    "cursor",
    "api:openai",
    "local-agent",
    "api:deepseek",
  ]);
  const saved = { ...panelLayout, order };
  assert.deepEqual(selectedWorkbenchAgents(saved), expected);
  assert.deepEqual(
    workbenchReadings(data, saved, now).map((r) => r.key),
    expected,
  );
  assert.deepEqual(
    configuredVendors(data, {
      ...defaultHUDConfig,
      workbenchSummary: true,
      panelLayout: saved,
    }).map((r) => r.key),
    expected,
  );
  const mcp = {
    ...saved,
    order: ["api:deepseek", ...order.filter((id) => id !== "api:deepseek")],
  };
  const revised = ["deepseek", "hermes", "openai", "local-agent"];
  assert.deepEqual(selectedWorkbenchAgents(mcp), revised);
  assert.deepEqual(
    workbenchReadings(data, mcp, now).map((r) => r.key),
    revised,
  );
  assert.deepEqual(
    configuredVendors(data, {
      ...defaultHUDConfig,
      workbenchSummary: true,
      panelLayout: mcp,
    }).map((r) => r.key),
    revised,
  );
});
