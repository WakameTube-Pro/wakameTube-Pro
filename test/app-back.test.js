"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { externalOrigins, appCsp, renderApp } = require("../server/app-back.js");

test("外部オリジンの集計と同梱アプリのCSP", () => {
  const html = '<script src="https://cdn.example:8443/a.js"></script><img src="https://site.example/x">';
  assert.deepEqual(externalOrigins(html, "site.example"), ["https://cdn.example:8443"]);

  const csp = appCsp('<script src="https://cdn.example/a.js"></script><img src="https://site.example/x">', "site.example");
  assert.match(csp, /connect-src 'self' https:\/\/cdn\.example/);
  assert.match(csp, /form-action 'self' https:\/\/cdn\.example/);
  assert.doesNotMatch(csp, /connect-src[^;]*https:\/\/site\.example/);
});

test("単体HTMLと空オリジンのCSP", () => {
  const csp = appCsp('<script src="https://cdn.example/a.js"></script>', "site.example", false, { allowSameOrigin: false });
  assert.match(csp, /connect-src https:\/\/cdn\.example/);
  assert.doesNotMatch(csp, /connect-src[^;]*'self'/);
  assert.doesNotMatch(csp, /form-action[^;]*'self'/);

  const local = appCsp("", "site.example", false);
  assert.match(local, /connect-src 'self' data: blob:/);
  assert.match(local, /form-action 'self'/);
  assert.doesNotMatch(local, /'none'\s+data:/);
  assert.doesNotMatch(local, /upgrade-insecure-requests/);

  const strict = appCsp("", "site.example", false, { allowSameOrigin: false });
  assert.match(strict, /connect-src data: blob:/);
  assert.doesNotMatch(strict, /connect-src[^;]*'self'/);
  assert.match(strict, /form-action 'none'/);
  assert.match(appCsp("", "site.example", true), /upgrade-insecure-requests/);
});

test("renderApp は同梱アプリに self を残した CSP を付ける", () => {
  const res = {
    req: { secure: false, get(name) { return name === "host" ? "site.example" : ""; } },
    headers: {},
    set(name, value) { this.headers[name.toLowerCase()] = value; },
    render(view, callback) { callback(null, "<html><body></body></html>"); },
    send(body) { this.body = body; },
  };
  renderApp(res, (error) => { throw error; }, "game/games/uno", "/game");
  assert.match(res.headers["content-security-policy"], /connect-src 'self' data: blob:/);
  assert.match(res.body, /wkt-back-link/);
});
