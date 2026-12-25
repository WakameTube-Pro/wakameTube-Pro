// ホーム左上のアクセスカウンター(外部サービスの画像)の明るさの確認(実ブラウザ)。
// 画像のURLが darkmode=auto だと、画像の中に「端末がダークのときは暗くする」指定が入っている。
//   サイトがライトのときは、端末の設定に関係なく、元の明るさで見えること(端末がダークのとき、暗くならない)
//   サイトがダークのときは、今までどおり(端末がダークなら暗く、ライトなら元のまま)
// 外部サービスの画像は、同じ作りの偽物(tests 内で作る SVG)に置き換える。外部通信なし。
// 使い方: node counter-e2e.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), http = require("http"), assert = require("assert");
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); process.stdout.write("  ✓ " + m + "\n"); };

process.env.SESSION_SECRET = "x".repeat(40);
const chat = require.resolve(path.join(root, "server/chat/index.js"));
require.cache[chat] = { id: chat, filename: chat, loaded: true, exports: { get: () => ({ closed: "test" }) } };
const out = console.log; console.log = console.error = console.warn = () => {};
const axios = require(require.resolve("axios", { paths: [root] }));
axios.get = async () => { throw new Error("offline"); };
const app = require(path.join(root, "server.js"));
const token = require(path.join(root, "server/auth.js")).createSessionToken();

// 本物のサービスと同じ形: 色のついた画像 + 「端末がダークのとき brightness(.6)」(utils/themify.js の darkmode=auto)
const COUNTER_SVG = `<?xml version="1.0" encoding="UTF-8"?><svg viewBox="0 0 80 40" width="80" height="40" xmlns="http://www.w3.org/2000/svg"><style>@media (prefers-color-scheme: dark) { svg { filter: brightness(.6); } }</style><rect width="80" height="40" fill="rgb(255,128,64)"/></svg>`;
const BASE = [255, 128, 64];

(async () => {
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + srv.address().port;
  const browser = await chromium.launch();
  const measure = async (theme, os) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: os });
    await ctx.addCookies([{ name: "wkt_session", value: token, url: base }]);
    await ctx.addInitScript((t) => { try { localStorage.setItem("wktTheme", t); localStorage.setItem("tutorialCompleted", "true"); } catch (e) { /* 保存できなければ何もしない */ } }, theme);
    let requests = 0, url = "";
    await ctx.route((u) => u.hostname === "count.getloli.com", (r) => { requests++; url = r.request().url(); r.fulfill({ status: 200, contentType: "image/svg+xml", body: COUNTER_SVG }); });
    await ctx.route((u) => !u.href.startsWith("http://127.0.0.1") && u.hostname !== "count.getloli.com", (r) => r.fulfill({ status: 204, body: "" }));
    const page = await ctx.newPage();
    await page.goto(base + "/wkt");
    const img = page.locator("img.wkt-counter");
    await img.waitFor();
    await page.waitForFunction(() => { const i = document.querySelector("img.wkt-counter"); return i && i.complete && i.naturalWidth > 0; });
    const png = (await img.screenshot()).toString("base64");
    const px = await page.evaluate(async (b64) => {
      const im = new Image(); im.src = "data:image/png;base64," + b64; await im.decode();
      const c = document.createElement("canvas"); c.width = im.width; c.height = im.height;
      const g = c.getContext("2d"); g.drawImage(im, 0, 0);
      return Array.from(g.getImageData(Math.floor(im.width / 2), Math.floor(im.height / 2), 1, 1).data).slice(0, 3);
    }, png);
    await ctx.close();
    return { px, requests, url };
  };
  const near = (a, b, tol = 4) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
  const dim = BASE.map((v) => Math.round(v * 0.6));
  try {
    let r = await measure("dark", "dark");
    ok(near(r.px, dim), `ダーク設定・端末ダーク: 今までどおり暗い ${JSON.stringify(r.px)} (期待 ${JSON.stringify(dim)})`);
    r = await measure("dark", "light");
    ok(near(r.px, BASE), `ダーク設定・端末ライト: 今までどおり元の明るさ ${JSON.stringify(r.px)}`);
    r = await measure("light", "dark");
    ok(near(r.px, BASE), `ライト設定・端末ダーク: 暗くならず、元の明るさ ${JSON.stringify(r.px)} (以前は ${JSON.stringify(dim)})`);
    ok(r.requests === 1, "画像の取得は1回だけ(カウンターが余計に増えない): " + r.requests);
    ok(/darkmode=auto/.test(r.url) && /@wakametube-pro-20261216/.test(r.url), "画像のURLは変えていない(数を引き継ぐ)");
    r = await measure("light", "light");
    ok(near(r.px, BASE), `ライト設定・端末ライト: 元の明るさ ${JSON.stringify(r.px)}`);
  } finally { await browser.close(); srv.closeAllConnections(); srv.close(); }
  out("counter e2e OK " + n);
  process.exit(0);
})().catch((e) => { out("NG:", (e && e.message) || e); process.exit(1); });
