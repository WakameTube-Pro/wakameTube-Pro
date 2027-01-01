"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const wrap = require("../server/async-handler.js");

test("async ハンドラの拒否を next へ渡す", async () => {
  const error = new Error("expected");
  let received;
  await wrap(async () => { throw error; })({}, {}, (err) => { received = err; });
  assert.equal(received, error);
});

test("同期の例外も next へ渡す", () => {
  const error = new Error("sync");
  let received;
  wrap(() => { throw error; })({}, {}, (err) => { received = err; });
  assert.equal(received, error);
});
