import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { addCatalog } from "@agent-hud/ui/format";
import type { Account, Quota } from "@agent-hud/protocol";
import {
  quotaResetTime,
  primaryResetWindow,
  workbenchResetAccounts,
} from "../src/workbench-reset.ts";

addCatalog(
  "zh-Hans",
  JSON.parse(
    readFileSync(
      new URL(import.meta.resolve("@agent-hud/protocol/locales/zh-Hans.json")),
      "utf8",
    ),
  ),
);

const now = Date.parse("2026-12-06T12:00:00Z");
const minute = 60_000;
const hour = 60 * minute;
const date = (offset: number) => new Date(now + offset).toISOString();

test("use elapsed days, hours or minutes, including the exact reset boundary", () => {
  for (const [offset, expected] of [
    [76 * hour + 42 * minute, "3d 4h"],
    [24 * hour, "1d 0h"],
    [24 * hour - 1, "23h 59m"],
    [hour + 4 * minute, "1h 04m"],
    [minute, "1m"],
    [minute - 1, "<1m"],
    [1, "<1m"],
  ] as const) {
    const reset = quotaResetTime(date(offset), now, "en");
    assert.equal(reset.label, `Resets in ${expected}`);
    assert.equal(reset.duration, expected);
  }
  assert.equal(
    quotaResetTime(date(52 * hour), now, "zh-Hans").label,
    "2d 4h 后重置",
  );
  assert.equal(quotaResetTime(date(0), now, "en").label, "Pending update");
  assert.equal(quotaResetTime(date(0), now, "en").duration, null);
  for (const reset of [null, "", "unreadable"]) {
    assert.deepEqual(quotaResetTime(reset, now, "en"), {
      at: null,
      label: "Reset time unavailable",
      duration: null,
      next: Infinity,
    });
  }
});

test("wake only when the displayed countdown changes or reaches its deadline", () => {
  for (const offset of [
    80 * hour + 27_321,
    24 * hour,
    23 * hour + 1337,
    minute,
    58_888,
    1,
  ]) {
    const reset = date(offset);
    const { label, next } = quotaResetTime(reset, now, "en");
    assert.equal(quotaResetTime(reset, next - 1, "en").label, label);
    assert.notEqual(quotaResetTime(reset, next, "en").label, label);
  }
  assert.equal(quotaResetTime(date(-1), now, "en").next, Infinity);
});

function window(id: string, accountId: string, resetAt: string | null): Quota {
  return {
    id,
    name: "Weekly limit",
    accountId,
    account: null,
    resetAt,
    usedPercent: null,
    status: "normal",
    vendor: "codex",
  };
}
const byVendor = new Map([
  [
    "codex",
    [
      window("old-week", "second", date(2 * hour)),
      window("new-week", "first", date(6 * hour)),
      window("short", "first", date(0)),
      window("undated", "first", null),
    ],
  ],
]);
const accounts = [
  { id: "second", label: "Second", current: false },
  { id: "first", label: "First", current: true },
] as Account[];

test("all visible windows keep their own account and schedule even without percentages", () => {
  const result = workbenchResetAccounts(
    "openai",
    byVendor,
    accounts,
    {},
    true,
    now,
    "en",
  );
  assert.deepEqual(
    result.groups.map((g) => [
      g.label,
      g.rows.map((r) => [r.quota.id, r.reset.label]),
    ]),
    [
      [
        "First",
        [
          ["new-week", "Resets in 6h 00m"],
          ["short", "Pending update"],
          ["undated", "Reset time unavailable"],
        ],
      ],
      ["Second", [["old-week", "Resets in 2h 00m"]]],
    ],
  );
  for (const key of ["deepseek", "hermes", "claude"]) {
    assert.deepEqual(
      workbenchResetAccounts(key, byVendor, accounts, {}, true, now, "en"),
      { groups: [], next: Infinity },
    );
  }
});

test("follow global and block countdown preferences, account filters and window ordering", () => {
  assert.equal(
    workbenchResetAccounts("openai", byVendor, accounts, {}, false, now, "en")
      .groups.length,
    0,
  );
  assert.equal(
    workbenchResetAccounts(
      "openai",
      byVendor,
      accounts,
      { blocks: { codex: { countdown: false } } },
      true,
      now,
      "en",
    ).groups.length,
    0,
  );
  const result = workbenchResetAccounts(
    "openai",
    byVendor,
    accounts,
    {
      blocks: {
        codex: {
          countdown: true,
          hiddenAccounts: ["second"],
          hiddenRows: ["short"],
          rows: ["undated", "new-week"],
        },
      },
    },
    false,
    now,
    "en",
  );
  assert.deepEqual(
    result.groups.flatMap((g) => g.rows.map((r) => r.quota.id)),
    ["undated", "new-week"],
  );
});

test("the main reading uses the deadline of its exact window after normalization", () => {
  const other = window("weekly", "second", date(2 * hour));
  const main = window("weekly", "first", date(7 * hour));
  const view = workbenchResetAccounts(
    "openai",
    new Map([["codex", [other, main]]]),
    accounts,
    {},
    true,
    now,
    "en",
  );
  assert.equal(
    primaryResetWindow(view.groups, { ...main })?.reset.at,
    Date.parse(main.resetAt!),
  );
  assert.equal(
    primaryResetWindow(view.groups, { ...main, vendor: "claude" }),
    undefined,
  );
  assert.equal(
    primaryResetWindow(view.groups, { ...main, accountId: "hidden" }),
    undefined,
  );
  assert.equal(primaryResetWindow([], main), undefined);
});
