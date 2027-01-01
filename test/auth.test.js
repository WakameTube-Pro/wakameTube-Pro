"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

function withAuth(env, fn) {
  const path = require.resolve("../server/auth.js");
  const old = { SESSION_SECRET: process.env.SESSION_SECRET, LOGIN_PASSWORD: process.env.LOGIN_PASSWORD };
  for (const key of Object.keys(old)) {
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  delete require.cache[path];
  try {
    fn(require(path));
  } finally {
    for (const key of Object.keys(old)) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
    delete require.cache[path];
  }
}

test("既定の認証コードを置かず、未設定ならログイン不可", () => {
  withAuth({ SESSION_SECRET: "s".repeat(32) }, (auth) => {
    assert.equal(auth.isConfigured(), false);
    assert.equal(auth.checkPassword("wakame"), false);
    assert.equal(auth.checkPassword(""), false);
  });
});

test("環境変数の認証コードと署名付きセッションを確認する", () => {
  withAuth({ SESSION_SECRET: "s".repeat(32), LOGIN_PASSWORD: "correct horse" }, (auth) => {
    assert.equal(auth.isConfigured(), true);
    assert.equal(auth.checkPassword("correct horse"), true);
    assert.equal(auth.checkPassword("wrong"), false);
    const token = auth.createSessionToken(1000);
    assert.equal(auth.verifySessionToken(token, 1000), true);
    assert.equal(auth.verifySessionToken(token, 1000 + 30 * 86400 * 1000), false);
    assert.equal(auth.verifySessionToken(token + "x", 1000), false);
  });
});
