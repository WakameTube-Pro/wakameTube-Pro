"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { isPrivateAddress, assertPublicHttpUrl, safeAxiosOptions } = require("../server/safe-url.js");

test("内部・予約・トンネル用のIPを拒否する", () => {
  const blocked = [
    "127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.1",
    "::1", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::",
  ];
  for (const ip of blocked) assert.equal(isPrivateAddress(ip), true, ip);
  assert.equal(isPrivateAddress("8.8.8.8"), false);
  assert.equal(isPrivateAddress("2606:4700:4700::1111"), false);
});

test("URL のスキームと内部ホストを検査する", () => {
  assert.throws(() => assertPublicHttpUrl("file:///etc/passwd"));
  assert.throws(() => assertPublicHttpUrl("http://127.0.0.1/"));
  assert.throws(() => assertPublicHttpUrl("http://localhost/"));
  assert.equal(assertPublicHttpUrl("https://example.com/").hostname, "example.com");
});

test("safeAxiosOptions は安全なエージェントと proxy:false を上書きできない", () => {
  const options = safeAxiosOptions({ proxy: true, httpAgent: {}, timeout: 1234 });
  assert.equal(options.proxy, false);
  assert.notEqual(options.httpAgent, {});
  assert.equal(options.timeout, 1234);
  assert.equal(typeof options.beforeRedirect, "function");
});
