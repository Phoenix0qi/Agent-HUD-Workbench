import assert from "node:assert/strict";
import { test } from "node:test";
import { chatLeaveWaitMs } from "../src/scene/useInlineChatLeave.ts";

test("moving out just after typing honors the configured collapse delay", () => {
  const departed = 1000;
  for (const delay of [0, 25, 50, 400, 1500]) {
    assert.equal(chatLeaveWaitMs(departed, 999, delay, departed), delay);
    assert.equal(chatLeaveWaitMs(departed, 999, delay, departed + delay), 0);
  }
});

test("typing again outside restarts the countdown from that keystroke", () => {
  assert.equal(chatLeaveWaitMs(1000, -Infinity, 50, 1045), 5);
  assert.equal(chatLeaveWaitMs(1000, 1040, 50, 1050), 40);
  assert.equal(chatLeaveWaitMs(1000, 1040, 50, 1090), 0);
});
