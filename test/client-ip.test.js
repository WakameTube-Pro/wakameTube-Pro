"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { clientIp, isSecureRequest } = require("../server/client-ip.js");

function request(remoteAddress, headers = {}, env = {}) {
  return {
    socket: { remoteAddress },
    headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
    get(name) { return this.headers[String(name).toLowerCase()] || ""; },
    env,
  };
}

test("未信用のソケットからの X-Forwarded-For は無視する", () => {
  const req = request("203.0.113.10", { "X-Forwarded-For": "192.0.2.1" });
  assert.equal(clientIp(req, {}), "203.0.113.10");
});

test("信用できるプロキシ経由の1件だけの転送ヘッダも使う", () => {
  const req = request("127.0.0.1", { "X-Forwarded-For": "192.0.2.1" });
  assert.equal(clientIp(req, {}), "192.0.2.1");
});

test("プロキシが追記した右端のIPを使い、左側の偽装値を使わない", () => {
  const req = request("127.0.0.1", { "X-Forwarded-For": "192.0.2.1, 198.51.100.20" });
  assert.equal(clientIp(req, {}), "198.51.100.20");
});

test("不正な右端の値はソケットのIPに戻す", () => {
  const req = request("127.0.0.1", { "X-Forwarded-For": "192.0.2.1, not-an-ip" });
  assert.equal(clientIp(req, {}), "127.0.0.1");
});

test("信用できるプロキシを右からたどり、内部プロキシをクライアントIPにしない", () => {
  const req = request("127.0.0.1", { "X-Forwarded-For": "192.0.2.10, 10.0.0.2" });
  assert.equal(clientIp(req, {}), "192.0.2.10");
});

test("Netlify / Vercel の専用ヘッダを信頼できる経路でだけ使う", () => {
  const nf = request("10.0.0.1", { "X-NF-Client-Connection-IP": "192.0.2.30" });
  assert.equal(clientIp(nf, { NETLIFY: "1" }), "192.0.2.30");
  const vc = request("10.0.0.1", { "X-Real-IP": "192.0.2.31" });
  assert.equal(clientIp(vc, { VERCEL: "1" }), "192.0.2.31");

  // 環境変数があっても、直接接続の利用者がヘッダを偽装して制限をすり抜けられない。
  const spoofed = request("203.0.113.10", {
    "X-NF-Client-Connection-IP": "192.0.2.30",
    "X-Real-IP": "192.0.2.31",
    "X-Forwarded-For": "192.0.2.32",
    "X-Forwarded-Proto": "https",
  });
  assert.equal(clientIp(spoofed, { NETLIFY: "1", VERCEL: "1" }), "203.0.113.10");
  assert.equal(isSecureRequest(spoofed, { NETLIFY: "1", VERCEL: "1" }), false);
  const disabled = request("10.0.0.1", { "X-NF-Client-Connection-IP": "192.0.2.30" });
  assert.equal(clientIp(disabled, { NETLIFY: "false" }), "10.0.0.1");
});

test("TRUST_PROXY_IPS は CIDR も指定できる", () => {
  const env = { TRUST_PROXY_IPS: "203.0.113.0/24" };
  const req = request("203.0.113.10", { "X-Forwarded-For": "192.0.2.40" });
  assert.equal(clientIp(req, env), "192.0.2.40");
  assert.equal(clientIp(request("198.51.100.10", { "X-Forwarded-For": "192.0.2.40" }), env), "198.51.100.10");
});

test("HTTPS 判定は信頼できる経路のヘッダだけを使う", () => {
  assert.equal(isSecureRequest(request("203.0.113.10", { "X-Forwarded-Proto": "https" }), {}), false);
  assert.equal(isSecureRequest(request("127.0.0.1", { "X-Forwarded-Proto": "https" }), {}), true);
  assert.equal(isSecureRequest(request("127.0.0.1", { "X-Forwarded-Proto": "http" }), {}), false);
  assert.equal(isSecureRequest(request("127.0.0.1", { "X-Forwarded-Proto": "https, http" }), {}), false);
  assert.equal(isSecureRequest(request("127.0.0.1", { "X-Forwarded-Proto": "http, https" }), {}), true);
});

test("IPv4-mapped loopback and connection-only TLS sockets are handled", () => {
  const mapped = request("::ffff:127.0.0.1", { "X-Forwarded-For": "192.0.2.50" });
  assert.equal(clientIp(mapped, {}), "192.0.2.50");
  const tls = { connection: { remoteAddress: "127.0.0.1", encrypted: true }, headers: {}, get() { return ""; } };
  assert.equal(isSecureRequest(tls, {}), true);
});
