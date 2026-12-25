// ホームの一番上の NEBULA と、開いた画面の上の URL を、本物の server.js と実ブラウザで確認する。外部通信なし。
// 使い方: node nebula-home.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), assert = require("assert");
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
const URL_ = "https://script.google.com/a/macros/tanabe.ed.jp/s/AKfycbwt-jPRM-MOlYoqOLja2eLq_FLeIPHv2LzganSylub1P2asCA-AFs-j1pfg8ixGVtdw/exec";

(async () => {
  const srv = app.listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
  await ctx.route((u) => u.hostname !== "127.0.0.1", (r) => r.fulfill({ contentType: "text/html", body: "<p>external</p>" }));
  await ctx.addCookies([{ name: "wkt_session", value: token, url: base }]);
  await ctx.addInitScript(() => { try { if (!localStorage.getItem("secretMode")) localStorage.setItem("secretMode", "off"); } catch (e) {} });
  const page = await ctx.newPage();

  await page.goto(`${base}/wkt`);
  const card = await page.locator(".neb-card").boundingBox(), h1 = await page.locator(".hero-section h1").boundingBox();
  ok(card && card.y < h1.y && card.y + card.height < 400, `ホームの一番上(題名より上)に出る (y=${Math.round(card.y)})`);
  ok((await page.locator(".neb-direct").getAttribute("href")) === URL_, "「直接開く」は NEBULA の URL");
  for (const w of [320, 390, 1280]) {
    await page.setViewportSize({ width: w, height: 780 });
    ok(await page.evaluate(() => [...document.querySelectorAll(".neb-card a")].every((a) => { const r = a.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }) && document.documentElement.scrollWidth <= innerWidth), `幅${w}px でもはみ出さない`);
  }
  await page.setViewportSize({ width: 390, height: 780 });

  await page.locator(".neb-open").click();
  await page.waitForURL(`${base}/tools/emb?id=neb&from=home`);
  await page.locator("#url-bar").waitFor();
  ok((await page.locator("#url-text").textContent()) === URL_ && (await page.locator("#url-open").getAttribute("href")) === URL_, "開いた画面の上に URL と「直接開く」(ホームと同じ URL)");
  const bar = await page.locator("#url-bar").boundingBox(), frame = await page.locator("#content-frame").boundingBox();
  ok(bar.y < 140 && frame.y >= bar.y + bar.height && frame.y + frame.height <= 780 && frame.height > 500, "URL は上の方にあり、下の枠は画面に収まる");
  ok((await page.locator("#content-frame").getAttribute("src")) === URL_, "枠の中にも読み込む");
  await page.getByRole("button", { name: "戻る" }).click();
  await page.waitForURL(`${base}/wkt`);
  ok(true, "ホームから開いたときの「戻る」はホームへ");

  await page.goto(`${base}/tools/emb?id=rtem`);
  ok(await page.locator("#url-bar").isHidden(), "ほかのツールには URL の行を出さない");
  await page.getByRole("button", { name: "戻る" }).click();
  await page.waitForURL(`${base}/tools`);
  ok(true, "ツール一覧から開いたときの「戻る」は今までどおり");

  // シークレットモード中(about:blank などの枠の中)でも、直接開くは普通のタブで開く
  await page.goto(`${base}/wkt`);
  await page.evaluate(() => { const f = document.createElement("iframe"); f.id = "wrap"; f.src = "/wkt"; f.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:2147483647"; document.body.append(f); });
  const [tab] = await Promise.all([ctx.waitForEvent("page"), page.frameLocator("#wrap").locator(".neb-direct").click()]);
  await tab.waitForLoadState();
  ok(tab.url() === URL_, "枠の中で押しても、about:blank に入れず NEBULA をそのまま開く");

  await browser.close(); srv.close();
  console.log = out; console.log("nebula-home OK " + n);
  process.exit(0);
})().catch((e) => { process.stderr.write("NG: " + e.stack + "\n"); process.exit(1); });
