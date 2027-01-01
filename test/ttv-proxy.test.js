"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const proxy = require("../controllers/other/ttv-proxy.js");

function request(remoteAddress, headers = {}) {
  const normalized = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return {
    socket: { remoteAddress },
    headers: normalized,
    get(name) { return this.headers[String(name).toLowerCase()] || ""; },
  };
}

test("TTV プロキシは同一オリジンの証拠を確認し、外部由来を拒否する", () => {
  const req = request("203.0.113.10", {
    Host: "site.example",
    "Sec-Fetch-Site": "same-origin",
    Referer: "https://site.example/other/twitch/live",
  });
  assert.equal(proxy.isSameApp(req, {}), true);

  const badOrigin = request("203.0.113.10", {
    Host: "site.example",
    "Sec-Fetch-Site": "same-origin",
    Origin: "https://evil.example",
  });
  const badReferer = request("203.0.113.10", {
    Host: "site.example",
    Referer: "https://evil.example/",
  });
  const crossSite = request("203.0.113.10", {
    Host: "site.example",
    "Sec-Fetch-Site": "cross-site",
    Referer: "https://site.example/",
  });
  assert.equal(proxy.isSameApp(badOrigin, {}), false);
  assert.equal(proxy.isSameApp(badReferer, {}), false);
  assert.equal(proxy.isSameApp(crossSite, {}), false);
  assert.equal(proxy.isSameApp(request("203.0.113.10", { Host: "site.example" }), {}), false);
});

test("TTV プロキシは転送ホストの信頼境界を検証する", () => {
  const untrusted = request("203.0.113.10", {
    Host: "internal.example",
    "X-Forwarded-Host": "site.example",
    Origin: "https://site.example",
    "Sec-Fetch-Site": "same-origin",
  });
  assert.equal(proxy.isSameApp(untrusted, {}), false);

  const trusted = request("10.0.0.2", {
    Host: "internal.example",
    "X-Forwarded-Host": "spoofed.example, site.example",
    Origin: "https://site.example",
    "Sec-Fetch-Site": "same-origin",
  });
  assert.equal(proxy.isSameApp(trusted, {}), true);
  const malformed = request("10.0.0.2", {
    Host: "internal.example",
    "X-Forwarded-Host": "site.example/path",
    Origin: "https://site.example",
  });
  assert.equal(proxy.isSameApp(malformed, {}), false);
});

test("TTV プロキシは Host の不正値と既定ポートの表記ゆれを扱う", () => {
  for (const host of ["site.example@evil.example", "site.example/path", "site.example,evil.example"]) {
    const req = request("203.0.113.10", { Host: host, Origin: "https://site.example" });
    assert.equal(proxy.isSameApp(req, {}), false, host);
  }

  for (const [host, origin] of [
    ["site.example:443", "https://site.example"],
    ["site.example:80", "http://site.example"],
    ["site.example:8443", "https://site.example:8443"],
  ]) {
    assert.equal(proxy.isSameApp(request("203.0.113.10", { Host: host, Origin: origin }), {}), true);
  }
  const wrongPort = request("203.0.113.10", { Host: "site.example:8443", Origin: "https://site.example" });
  assert.equal(proxy.isSameApp(wrongPort, {}), false);
});
