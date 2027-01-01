"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const utopia = require("../server/utopia.js");

function response() {
  return {
    headers: {},
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    send(body) { this.body = Buffer.isBuffer(body) ? body.toString("utf8") : String(body); return this; },
  };
}

test("safe mode removes upstream active content and does not inject a blocked shim", () => {
  const res = response();
  utopia.sendProxiedHtml(res, 200,
    '<html><head></head><body onload="alert(1)"><script>alert(2)</script><iframe src="https://example.com/"></iframe><a href="/next">next</a></body></html>',
    "https://example.com/", { UTOPIA_PROXY: "on" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.includes("<script"), false);
  assert.equal(res.body.includes("utopia-shim"), false);
  assert.equal(res.body.includes("onload="), false);
  assert.equal(res.body.includes("iframe"), false);
  assert.match(res.headers["content-security-policy"], /script-src 'none'/);
  assert.match(res.headers["content-security-policy"], /frame-src 'none'/);
  assert.equal(res.body.includes("/tools/pro/utopia/page?url="), true);
});

test("unsafe mode is explicit and retains the normal client shim", () => {
  const res = response();
  utopia.sendProxiedHtml(res, 200, "<html><head></head><body><script>window.example = true</script></body></html>", "https://example.com/", { UTOPIA_PROXY: "on-unsafe" });
  assert.equal(res.body.includes("window.example = true"), true);
  assert.equal(res.body.includes("utopia-shim"), true);
  assert.equal(res.headers["content-security-policy"], undefined);
});

test("rewriteHtml keeps the shim by default for existing callers", () => {
  const html = utopia.rewriteHtml("<html><head></head><body></body></html>", "https://example.com/");
  assert.equal(html.includes("utopia-shim"), true);
  const safe = utopia.rewriteHtml("<html><head></head><body></body></html>", "https://example.com/", { includeShim: false });
  assert.equal(safe.includes("utopia-shim"), false);
});

test("Undici lookup returns an array when all addresses were requested", async (t) => {
  const dns = require("node:dns");
  const originalLookup = dns.lookup;
  dns.lookup = (hostname, options, callback) => callback(null, [
    { address: "127.0.0.1", family: 4 },
    { address: "8.8.8.8", family: 4 },
  ]);
  t.after(() => { dns.lookup = originalLookup; });
  const lookup = (options) => new Promise((resolve, reject) => {
    utopia.safeUndiciLookup("example.test", options, (error, address, family) => {
      if (error) reject(error); else resolve({ address, family });
    });
  });
  assert.deepEqual(await lookup({ all: true }), { address: [{ address: "8.8.8.8", family: 4 }], family: undefined });
  assert.deepEqual(await lookup({ all: false }), { address: "8.8.8.8", family: 4 });
});

test("SSRF checks reject local and tunnel addresses but allow public addresses", () => {
  for (const ip of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::"]) {
    assert.equal(utopia.isBlockedIp(ip), true, ip);
  }
  assert.equal(utopia.isBlockedIp("8.8.8.8"), false);
  assert.equal(utopia.isBlockedIp("2606:4700:4700::1111"), false);
  assert.throws(() => utopia.normalizeInputUrl("https://user:pass@example.com/"));
  assert.throws(() => utopia.normalizeInputUrl("http://127.0.0.1/"));
  assert.equal(utopia.normalizeInputUrl("https://example.com/").hostname, "example.com");
});
