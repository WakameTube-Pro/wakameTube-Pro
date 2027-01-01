"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const express = require("express");
const undici = require("undici");
const utopia = require("../server/utopia.js");

async function testServer(t) {
  const app = express();
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());
  app.use("/tools/pro/utopia", utopia.router);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function request(url, options = {}) {
  const method = options.method || "GET";
  const body = options.body;
  const headers = { ...(options.headers || {}) };
  if (body !== undefined) headers["Content-Length"] = String(Buffer.byteLength(body));
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function mockUpstream(t) {
  const originalFetch = undici.fetch;
  const originalMode = process.env.UTOPIA_PROXY;
  const calls = [];
  process.env.UTOPIA_PROXY = "on";
  undici.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response("<html><head></head><body><p>upstream ok</p></body></html>", {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  };
  t.after(() => {
    undici.fetch = originalFetch;
    if (originalMode === undefined) delete process.env.UTOPIA_PROXY;
    else process.env.UTOPIA_PROXY = originalMode;
  });
  return calls;
}

test("Utopia の submit/form は POST 本文と GET query を上流へ中継する", async (t) => {
  const calls = mockUpstream(t);
  const base = await testServer(t);

  const target = "https://8.8.8.8/form";
  const token = Buffer.from(target).toString("base64url");
  const body = "name=alice&tag=a&tag=b";
  const postResponse = await request(`${base}/tools/pro/utopia/submit/t/${token}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  assert.equal(postResponse.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, target);
  assert.equal(calls[0].options.method, "POST");
  assert.equal(Buffer.from(calls[0].options.body).toString("utf8"), body);
  assert.equal(calls[0].options.headers["content-type"], "application/x-www-form-urlencoded");
  assert.match(postResponse.headers["content-security-policy"], /script-src 'none'/);

  const getTarget = "https://8.8.8.8/search?existing=1";
  const query = `url=${encodeURIComponent(getTarget)}&q=hello&tag=a&tag=b`;
  const getResponse = await request(`${base}/tools/pro/utopia/form?${query}`);
  assert.equal(getResponse.status, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, "https://8.8.8.8/search?existing=1&q=hello&tag=a&tag=b");
  assert.equal(calls[1].options.method, "GET");
  assert.equal(calls[1].options.body, undefined);
});
