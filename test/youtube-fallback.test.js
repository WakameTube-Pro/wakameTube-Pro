"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fallback = require("../server/youtube-api-fallback.js");

test("秒・ミリ秒・壊れた duration を区別する", () => {
  assert.equal(fallback.parseDuration("1:02:03"), 3723);
  assert.equal(fallback.parseDuration("02:03"), 123);
  assert.equal(fallback.parseDuration("1:bad:2"), 0);
  assert.equal(fallback.secondsToDurationText(123), "2:03");
  assert.equal(fallback.secondsToDurationText(3723), "1:02:03");
  assert.equal(fallback.msToDurationText(123000), "2:03");
});

test("欠落した視聴回数を undefined にしない", () => {
  const info = fallback.convertVideoInfo({
    primary_info: { title: { text: "title" } },
    channels: [],
    watch_next_feed: [{ id: "abcdefghijk", title: "next" }],
  }, "abcdefghijk");
  assert.equal(info.watch_next_feed[0].viewCount, "");
  assert.equal(info.watch_next_feed[0].title, "next");
});

test("フォールバックの概要欄もHTMLをエスケープする", () => {
  const info = fallback.convertVideoInfo({
    primary_info: { title: { text: "title" } },
    channels: [],
    secondary_info: { description: { text: "<img src=x onerror=alert(1)> https://example.com" } },
    watch_next_feed: [],
  }, "abcdefghijk");
  assert.equal(info.description, "<img src=x onerror=alert(1)> https://example.com");
  assert.equal(info.descriptionHtml.includes("<img"), false);
  assert.equal(info.descriptionHtml.includes("&lt;img"), true);
  assert.equal(info.descriptionHtml.includes('<a href="https://example.com"'), true);
});
