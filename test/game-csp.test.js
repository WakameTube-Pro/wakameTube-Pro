"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const express = require("express");
const minecraftSource = require("../server/minecraft-source.js");
const gameRouter = require("../routes/game.js");

function request(url) {
  return new Promise((resolve, reject) => {
    http.get(url, { headers: { Host: "site.example" } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers }));
    }).on("error", reject);
  });
}

test("Minecraft route は同一オリジンを除いた厳しい CSP を付ける", async (t) => {
  const originalForEnv = minecraftSource.forEnv;
  const originalBundledGet = minecraftSource.bundled.get;
  minecraftSource.forEnv = () => ({
    get: async () => ({
      source: "github",
      body: Buffer.from('<script src="https://cdn.example/a.js"></script><img src="https://site.example/api">'),
      etag: '"test"',
      gzip: null,
    }),
  });
  minecraftSource.bundled.get = async () => { throw new Error("bundled fallback should not be used"); };
  t.after(() => {
    minecraftSource.forEnv = originalForEnv;
    minecraftSource.bundled.get = originalBundledGet;
  });

  const app = express();
  app.use("/game", gameRouter);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const response = await request(`http://127.0.0.1:${server.address().port}/game/games/minecraft`);
  assert.equal(response.status, 200);
  const csp = response.headers["content-security-policy"];
  assert.match(csp, /connect-src https:\/\/cdn\.example/);
  assert.doesNotMatch(csp, /connect-src[^;]*'self'/);
  assert.doesNotMatch(csp, /form-action[^;]*'self'/);
  assert.match(csp, /frame-src 'none'/);
  assert.match(csp, /base-uri 'none'/);
  assert.equal(response.headers["x-minecraft-source"], "github");
});
