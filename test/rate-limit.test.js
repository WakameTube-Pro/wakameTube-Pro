"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createRateLimiter } = require("../server/rate-limit.js");

test("上限とウィンドウをまたいで制限する", () => {
  let now = 0;
  const check = createRateLimiter({ windowMs: 1000, max: 2, now: () => now });
  assert.equal(check("a").allowed, true);
  assert.equal(check("a").allowed, true);
  const blocked = check("a");
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSec, 1);
  assert.equal(check("b").allowed, true);
  now = 1000;
  assert.equal(check("a").allowed, true);
});
