"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

process.env.AI_API_BASE = "https://ai.example/v1";
process.env.AI_API_KEY = "environment-key";
process.env.AI_CHAT_TIMEOUT_MS = "1000";
process.env.AI_CHAT_TOTAL_TIMEOUT_MS = "60";
const ai = require("../server/ai.js");

function jsonResponse(value, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => value,
    text: async () => typeof value === "string" ? value : JSON.stringify(value),
  };
}

function modelsResponse() {
  return jsonResponse({ data: [{ id: "test-model", type: "chat", name: "Test model" }] });
}

function pendingFetch(url, options, calls) {
  calls.push({ url: String(url), options });
  return new Promise((resolve, reject) => {
    const signal = options && options.signal;
    if (!signal) return;
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

test("a supplied key takes precedence over the environment key", async (t) => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return modelsResponse();
  };
  t.after(() => { global.fetch = originalFetch; });
  await ai.getModels("user-key");
  assert.equal(calls[0].options.headers.Authorization, "Bearer user-key");
  assert.equal(ai.resolveKey("user-key"), "user-key");
});

test("model lookup failure is returned as a configuration/upstream error", async (t) => {
  const originalFetch = global.fetch;
  global.fetch = async () => jsonResponse({ error: "no" }, 401);
  t.after(() => { global.fetch = originalFetch; });
  const result = await ai.chat({ model: "test-model", messages: [{ role: "user", content: "hello" }] }, "user-key");
  assert.equal(result.status, 502);
  assert.equal(result.json.code, "models");
  assert.equal(JSON.stringify(result.json).includes("user-key"), false);
});

test("the total deadline covers a stalled model lookup", async (t) => {
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = (url, options) => pendingFetch(url, options, calls);
  t.after(() => { global.fetch = originalFetch; });
  const started = Date.now();
  const result = await ai.chat({ model: "test-model", messages: [{ role: "user", content: "hello" }] }, "user-key");
  assert.equal(result.status, 504);
  assert.equal(result.json.code, "timeout");
  assert.ok(Date.now() - started < 500, "model lookup should be aborted by the total deadline");
});

test("the total deadline covers a stalled chat response body", async (t) => {
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    if (String(url).endsWith("/models")) return modelsResponse();
    return pendingFetch(url, options, []);
  };
  t.after(() => { global.fetch = originalFetch; });
  const started = Date.now();
  const result = await ai.chat({ model: "test-model", messages: [{ role: "user", content: "hello" }] }, "user-key");
  assert.equal(result.status, 504);
  assert.equal(result.json.code, "timeout");
  assert.ok(Date.now() - started < 500, "chat request should be aborted by the total deadline");
});

test("a successful chat response keeps the Helios response schema", async (t) => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    if (String(url).endsWith("/models")) return modelsResponse();
    return jsonResponse({ choices: [{ message: { content: "Hello" } }], usage: { prompt_tokens: 1, completion_tokens: 2 } });
  };
  t.after(() => { global.fetch = originalFetch; });
  const result = await ai.chat({ model: "test-model", messages: [{ role: "user", content: "hello" }] }, "user-key");
  assert.equal(result.status, 200);
  assert.equal(result.json.ok, true);
  assert.equal(result.json.reply, "Hello");
  assert.equal(result.json.model, "test-model");
  assert.equal(result.json.usage.completion_tokens, 2);
});
