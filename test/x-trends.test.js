"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const express = require("express");

const routerPath = require.resolve("../controllers/other/x.js");

function loadRouter() {
  delete require.cache[routerPath];
  return require(routerPath);
}

async function testServer(t, router) {
  const app = express();
  app.use("/x", router);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function request(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      }));
    }).on("error", reject);
  });
}

test("X /api/trends は正常応答と上流エラーを扱う", async (t) => {
  const originalFetch = global.fetch;
  const originalError = console.error;
  const calls = [];
  let implementation;
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return implementation(String(url), options);
  };
  console.error = () => {};
  t.after(() => {
    global.fetch = originalFetch;
    console.error = originalError;
    delete require.cache[routerPath];
  });

  implementation = async (url) => {
    if (url.includes("mhdinfo")) {
      return new Response(JSON.stringify({ eappid: "id-123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("pickup_ranking")) {
      return new Response(JSON.stringify({
        PickUpBurstRanking: {
          LastUpdateTime: "2026-12-31T00:00:00Z",
          Result: [{ Title: "one" }, { Title: "one" }, { Title: "two" }],
        },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    throw new Error(`unexpected URL: ${url}`);
  };
  const successBase = await testServer(t, loadRouter());
  const success = await request(`${successBase}/x/api/trends`);
  assert.equal(success.status, 200);
  assert.deepEqual(JSON.parse(success.body), {
    updated: "2026-12-31T00:00:00Z",
    items: ["one", "two"],
  });
  assert.equal(success.headers["cache-control"], "private, max-age=60");
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /eappid=id-123/);

  calls.length = 0;
  implementation = async () => new Response("upstream unavailable", { status: 503 });
  const errorBase = await testServer(t, loadRouter());
  const failure = await request(`${errorBase}/x/api/trends`);
  assert.equal(failure.status, 502);
  assert.deepEqual(JSON.parse(failure.body), { error: "トレンドを取得できませんでした。" });
  // eappid の取得を一度だけ再試行する。
  assert.equal(calls.length, 2);
});
