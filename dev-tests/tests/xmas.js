// クリスマスの見た目 (public/js/wkt-xmas.js) を、本物の server.js と実ブラウザで確認する。外部通信なし。
// 使い方: node xmas.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), fs = require("fs"), assert = require("assert");
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); process.stdout.write("  ✓ " + m + "\n"); };

process.env.FIRST_FORM = "off";
process.env.SESSION_SECRET = "x".repeat(40);
const chat = require.resolve(path.join(root, "server/chat/index.js"));
require.cache[chat] = { id: chat, filename: chat, loaded: true, exports: { get: () => ({ closed: "test" }) } };
const out = console.log; console.log = console.error = console.warn = () => {};
require(path.join(root, "server/youtube.js")).getClient = async () => ({});
const app = require(path.join(root, "server.js"));
const token = require(path.join(root, "server/auth.js")).createSessionToken();

(async () => {
  const srv = app.listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, timezoneId: "Asia/Tokyo" });
  // アクセスカウンターは、実物に近い大きさの仮画像にする(止めると代替テキストが出て、幅が変わる)
  const counter = '<svg xmlns="http://www.w3.org/2000/svg" width="126" height="40"></svg>';
  await ctx.route((u) => u.hostname !== "127.0.0.1", (r) => r.fulfill(r.request().url().includes("getloli") ? { contentType: "image/svg+xml", body: counter } : { body: "" }));
  await ctx.addCookies([{ name: "wkt_session", value: token, url: base }]);
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(e.stack || e.message));
  const open = async (date, url = "/blog/b/wkthelp") => { await page.clock.setFixedTime(new Date(date)); await page.goto(base + url); };
  const state = () => page.evaluate(() => {
    const shown = (s) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== "none"; };
    return { on: document.documentElement.classList.contains("wkt-xmas"), buttons: document.querySelectorAll(".wkt-xmas-btn").length, lights: shown(".wkt-lights"), theme: document.documentElement.getAttribute("data-wkt-theme") };
  });
  const btn = page.getByRole("button", { name: "クリスマスの見た目" });

  await open("2026-12-01T00:00:00+09:00");
  let s = await state();
  ok(s.on && s.lights && s.buttons === 1, "12/1: 最初からオン(電飾・🎄ボタン)。雪は winter.js");
  await page.getByRole("button", { name: /^テーマ/ }).click();
  s = await state();
  ok(s.theme === "light" && s.on, "テーマを変えても、クリスマスはオンのまま");
  await btn.click();
  s = await state();
  ok(!s.on && !s.lights && s.theme === "light", "🎄でオフ。テーマは変わらない");
  ok((await btn.getAttribute("aria-pressed")) === "false", "ボタンの状態がオフになる");
  await open("2026-12-25T23:59:00+09:00");
  s = await state();
  ok(!s.on && s.buttons === 1, "同じ年は、オフのまま。ボタンは残る");
  await open("2027-12-10T12:00:00+09:00");
  s = await state();
  ok(s.on && s.lights, "翌年の季節は、またオンから始まる");
  for (const d of ["2026-11-30T23:59:00+09:00", "2026-12-26T00:00:00+09:00"]) {
    await open(d);
    s = await state();
    ok(!s.on && !s.lights && s.buttons === 0, `期間の外(${d.slice(0, 10)})は、飾りもボタンも出ない`);
  }

  await open("2027-12-10T12:00:00+09:00", "/wkt");
  ok((await state()).buttons === 1, "ホームにもボタンが出る");
  for (const w of [320, 360, 390]) {
    await page.setViewportSize({ width: w, height: 780 });
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".wkt-hdr-right button")].every((b) => b.getBoundingClientRect().right <= innerWidth)), `幅${w}px でもヘッダーのボタンがはみ出さない`);
  }
  ok(!errors.some((e) => e.includes("wkt-xmas")), "クリスマスの処理で script エラーが出ていない"); // 外部の jQuery は止めているので、そのエラーは数えない

  await browser.close(); srv.close();
  console.log = out; console.log("xmas OK " + n);
  process.exit(0);
})().catch((e) => { process.stderr.write("NG: " + e.stack + "\n"); process.exit(1); });
