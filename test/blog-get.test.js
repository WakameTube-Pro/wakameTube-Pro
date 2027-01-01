"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { sendBlogHtml } = require("../controllers/blog/getblog.js");

test("external blog HTML is sandboxed and active content is removed", () => {
  const headers = {};
  let body;
  const res = {
    set(name, value) { headers[name.toLowerCase()] = value; },
    type(value) { headers["content-type"] = value; return this; },
    send(value) { body = value; return this; },
  };
  sendBlogHtml(res, '<html><body onload="alert(1)"><script>alert(2)</script><iframe src="https://example.com"></iframe><p>article</p></body></html>');
  assert.match(headers["content-security-policy"], /sandbox/);
  assert.match(headers["content-security-policy"], /script-src 'none'/);
  assert.match(headers["content-security-policy"], /form-action 'none'/);
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(body.includes("<script"), false);
  assert.equal(body.includes("iframe"), false);
  assert.equal(body.includes("onload="), false);
  assert.equal(body.includes("article"), true);
});
