// 再生できないときの自動切替が、「サーバー側で取得に失敗した画面」をはさんでも Edu再生まで進むことを、実ブラウザで確認する。
// Render で起きた状況を再現する: YouTube の情報取得は失敗、1つ目のサーバーの動画URLは 403(IP制限)、ほかは取得に失敗。
// 使い方: node fallback-e2e.js [実行用ディレクトリ。既定 ../run]  (playwright が必要。外部通信なし)
"use strict";
const path = require("path"), http = require("http"), assert = require("assert");
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); process.stdout.write("  ✓ " + m + "\n"); };

process.env.SESSION_SECRET = "x".repeat(40);
const chat = require.resolve(path.join(root, "server/chat/index.js"));
require.cache[chat] = { id: chat, filename: chat, loaded: true, exports: { get: () => ({ closed: "test" }) } };
const out = console.log; console.log = () => {}; console.error = console.warn = () => {};
const axios = require(require.resolve("axios", { paths: [root] }));
axios.get = async () => { throw new Error("offline"); };
const wk = require(path.join(root, "server/wakame.js")), yt = require(path.join(root, "server/youtube.js"));
let locked;
wk.getYouTube = async (id, api) => {
  if (api !== "acethinker") throw new Error(api + " は失敗");
  return { streamUrls: [{ url: locked + "/videoplayback?ip=172.56.16.152", name: "360p", container: "統合" }], audioUrls: [] };
};
yt.infoGet = async () => { throw new Error("Sign in to confirm you’re not a bot"); };
const app = require(path.join(root, "server.js"));
const token = require(path.join(root, "server/auth.js")).createSessionToken();

(async () => {
  const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r("http://127.0.0.1:" + s.address().port)));
  const deny = http.createServer((q, s) => { s.writeHead(403); s.end(); });
  const srv = http.createServer(app);
  locked = await listen(deny);
  const base = await listen(srv);
  const browser = await chromium.launch();
  const open = async (order) => {
    const ctx = await browser.newContext();
    await ctx.addCookies([{ name: "wkt_session", value: token, url: base }, { name: "wktServers", value: order, url: base }]);
    // 失敗画面の初回向けの案内は、表示済みにする (ボタンの上に重なるため)
    await ctx.addInitScript(() => { try { localStorage.setItem("tutorialCompleted", "true"); } catch (e) { /* 使えなくてもよい */ } });
    const page = await ctx.newPage();
    await page.route((u) => !u.href.startsWith("http://127.0.0.1"), (r) => r.fulfill({ status: 204, body: "" }));
    const seen = [];
    page.on("framenavigated", (f) => { if (f === page.mainFrame()) seen.push(f.url().replace(base, "")); });
    return { ctx, page, seen };
  };
  const ID = "RH24wbgMcqk";
  try {
    let { ctx, page, seen } = await open("acethinker");
    await page.goto(base + "/wkt/watch/" + ID);
    await page.waitForURL("**/wkt/yt/edu/" + ID, { timeout: 60000 });
    ok(true, "403 の動画から始めて、Edu再生まで自動で進む");
    ok(["invidious", "freemake", "siawaseok", "rapidapi", "min-tube2-api"].every((s) => seen.includes(`/wkt/watch/${ID}?server=${s}`)), "残りのサーバーを、優先順に1つずつ試している");
    await page.waitForSelector("iframe[src*='youtubeeducation.com/embed/" + ID + "']", { state: "attached" });
    ok(true, "Edu再生の埋め込みが表示される");
    // Edu まで試したあとは、くり返さない
    await page.goto(base + "/wkt/watch/" + ID + "?server=freemake");
    await page.waitForSelector("#wktAutoRetry:not([hidden])");
    ok((await page.textContent("#wktAutoRetry")).includes("すべての方法を試しました"), "全部試したあとは、止まって知らせる");
    await ctx.close();

    ({ ctx, page, seen } = await open("freemake"));
    await page.goto(base + "/wkt/watch/" + ID);
    await page.click("#wktAutoRetry button");
    await page.waitForTimeout(4500);
    ok(page.url() === base + "/wkt/watch/" + ID, "「止める」を押すと、進まない");
    await ctx.close();
  } finally { await browser.close(); srv.closeAllConnections(); srv.close(); deny.close(); }
  out("fallback e2e OK " + n);
  process.exit(0);
})().catch((e) => { out("NG:", e && e.message || e); process.exit(1); });
