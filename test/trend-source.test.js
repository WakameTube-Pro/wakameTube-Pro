"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createTrendSource } = require("../server/trend-source.js");

function httpReturning(handler) {
  const calls = [];
  return {
    calls,
    async get(url, options) {
      calls.push({ url, options });
      return { data: await handler(url) };
    },
  };
}

test("null instance entries do not prevent the remaining live sources from loading", async () => {
  const http = httpReturning((url) => {
    if (url.includes("Invidious/yes.json")) return [null, "https://public.example"];
    if (url.includes("/api/v1/trending")) return [{ id: "live" }];
    if (url.includes("shellTrend")) return [];
    return { trending: [] };
  });
  const source = createTrendSource({ http });
  const data = await source.get();
  assert.deepEqual(data.topVideos_inv, [{ id: "live" }]);
  assert.equal(http.calls.some((call) => call.url.includes("public.example/api/v1/trending")), true);
});

test("private instance URLs are skipped before the upstream request", async () => {
  const http = httpReturning((url) => {
    if (url.includes("Invidious/yes.json")) return ["http://127.0.0.1", "https://public.example"];
    if (url.includes("/api/v1/trending")) return [];
    if (url.includes("shellTrend")) return [];
    return {};
  });
  const source = createTrendSource({ http });
  await source.get();
  assert.equal(http.calls.some((call) => call.url.includes("127.0.0.1/api")), false);
  assert.equal(http.calls.some((call) => call.url.includes("public.example/api")), true);
});
