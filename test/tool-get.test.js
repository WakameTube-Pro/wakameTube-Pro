"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { decodeTargetUrl, rewriteAnchorHrefs } = require("../controllers/tool/src/get.js");

test("Express で一度デコード済みの URL を二度デコードしない", () => {
  assert.equal(decodeTargetUrl("https://example.com/a%2525"), "https://example.com/a%2525");
  assert.equal(decodeTargetUrl("https://example.wakame02.com/"), "https://example.com/");
});

test("シングル引用符・引用符なしの href も変換し、data-href と javascript: は触らない", () => {
  const input = `<a href='https://example.com/a'>a</a><a href=/foo>b</a><a data-href="https://example.com/c">c</a><a href="javascript:alert(1)">d</a>`;
  const output = rewriteAnchorHrefs(input, new URL("https://base.example/"));
  assert.match(output, /href="\/tools\/html\/get\/https%3A%2F%2Fexample\.wakame02\.com%2Fa"/);
  assert.match(output, /href="\/tools\/html\/get\/https%3A%2F%2Fbase\.wakame02\.example%2Ffoo"/);
  assert.match(output, /data-href="https:\/\/example\.com\/c"/);
  assert.match(output, /href="javascript:alert\(1\)"/);
});
