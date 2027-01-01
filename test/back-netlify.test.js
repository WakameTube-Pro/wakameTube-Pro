"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const back = require("../controllers/tube/back.js");

function request(remoteAddress, headers = {}) {
  const normalized = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return {
    socket: { remoteAddress },
    headers: normalized,
    get(name) { return this.headers[String(name).toLowerCase()] || ""; },
  };
}

function envSetter(t) {
  const names = ["NETLIFY", "SITE_ID"];
  const old = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (old[name] === undefined) delete process.env[name];
      else process.env[name] = old[name];
    }
  });
  return (values) => {
    for (const name of names) delete process.env[name];
    Object.assign(process.env, values);
  };
}

test("Netlify の委譲は環境変数と信頼できるソケットを組み合わせて判定する", (t) => {
  const setEnv = envSetter(t);
  setEnv({});
  const headerOnly = request("127.0.0.1", { "X-NF-Request-Id": "spoofed" });
  assert.equal(back.isNetlifyReq(headerOnly), false);

  setEnv({ NETLIFY: "1" });
  const direct = request("203.0.113.10", { "X-NF-Request-Id": "spoofed" });
  assert.equal(back.isNetlifyReq(direct), false);
  const proxied = request("10.0.0.2", { "X-NF-Request-Id": "request-id" });
  assert.equal(back.isNetlifyReq(proxied), true);

  setEnv({ SITE_ID: "site-id" });
  assert.equal(back.isNetlifyReq(request("127.0.0.1")), true);
  assert.equal(back.isNetlifyReq(request("203.0.113.10")), false);

  setEnv({ NETLIFY: "false" });
  assert.equal(back.isNetlifyReq(request("127.0.0.1")), false);
});
