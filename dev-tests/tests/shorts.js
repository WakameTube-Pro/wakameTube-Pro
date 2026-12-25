// ショート画面(/wkt/shorts)を、本物の server.js と実ブラウザで確認する。外部通信なし(YouTube・埋め込みプレーヤーは偽物)。
// 使い方: node shorts.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); process.stdout.write("  ✓ " + m + "\n"); };

process.env.FIRST_FORM = "off";
process.env.SESSION_SECRET = "x".repeat(40);
delete process.env.YOUTUBE_API_KEY;
const chat = require.resolve(path.join(root, "server/chat/index.js"));
require.cache[chat] = { id: chat, filename: chat, loaded: true, exports: { get: () => ({ closed: "test" }) } };

const sid = (i) => "S" + String(i).padStart(10, "0");
const axios = require(require.resolve("axios", { paths: [root] }));
axios.get = async (url) => {
  url = String(url);
  if (url.includes("apis/Invidious/yes.json")) return { data: ["https://inv.example.com"] };
  if (url.includes("defaultKey.json")) return { data: { id: "edurl_toka1" } };
  if (url.includes("/Education/")) return { data: { result: "?autoplay=1&mute=0&embed_config=%7B%22enc%22%3A%22abc%22%7D&start=0" } };
  if (url.startsWith("https://www.youtube.com/oembed")) {
    const id = decodeURIComponent(url).split("/shorts/")[1];
    return { data: { title: `題名 ${id} <b>&</b> #ねこ`, author_name: "テストch" } };
  }
  if (url.startsWith("https://inv.example.com/api/v1/search")) {
    return { data: [{ type: "video", videoId: "INVSHORT001", title: "Invの短い動画", lengthSeconds: 40 }, { type: "video", videoId: "INVLONG0001", title: "長い動画", lengthSeconds: 900 }] };
  }
  throw new Error("network blocked: " + url);
};

const out = console.log; console.log = console.warn = console.error = () => {};
const yt = require(path.join(root, "server/youtube.js"));
const reelCalls = [], searchCalls = [];
let reelDown = false, searchDown = false, next = 0;
const lockup = (i) => ({ type: "ShortsLockupView", on_tap_endpoint: { payload: { videoId: sid(i) } }, overlay_metadata: { primary_text: "検索 " + i } });
yt.setClient({
  getShortsVideoInfo: async (id) => {
    reelCalls.push(id);
    if (reelDown) throw new Error("Request failed with status code 403");
    return { watch_next_feed: Array.from({ length: 5 }, () => ({ payload: { videoId: sid(++next + 100) } })) };
  },
  search: async (q, filters) => {
    searchCalls.push([q, filters]);
    if (searchDown) throw new Error("403");
    return { results: [{ type: "ReelShelf", items: [1, 2, 3, 4, 5].map(lockup) }, { type: "Video", id: "LONGVIDEO01", title: "長い", duration: { seconds: 900 } }] };
  },
});
const app = require(path.join(root, "server.js"));
const token = require(path.join(root, "server/auth.js")).createSessionToken();
const fakeEmbed = "<body style='margin:0;background:#246;color:#fff'>player<script>window.msgs=[];addEventListener('message',e=>msgs.push(e.data))</script></body>";

(async () => {
  const srv = app.listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const get = async (p, cookie = true) => {
    const r = await fetch(base + p, { headers: cookie ? { cookie: `wkt_session=${token}` } : {}, redirect: "manual" });
    return { status: r.status, body: await r.text() };
  };
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true });
  await ctx.route((u) => u.hostname !== "127.0.0.1", (r) => r.fulfill(/youtube(education|-nocookie)\.com\/embed\//.test(r.request().url()) ? { contentType: "text/html", body: fakeEmbed } : { body: "" }));
  await ctx.route("**/wkt/back/vi/**", (r) => r.fulfill({ body: "" }));
  await ctx.addCookies([{ name: "wkt_session", value: token, url: base }]);
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(e.stack || e.message));

  const state = () => page.evaluate(() => {
    const slides = [...document.querySelectorAll(".slide")], frames = [...document.querySelectorAll("iframe")];
    const i = slides.findIndex((s) => s.querySelector("iframe"));
    return { count: slides.length, frames: frames.length, index: i, id: slides[i]?.dataset.id, src: frames[0]?.src || "" };
  });
  const waitIndex = (i) => page.waitForFunction((i) => [...document.querySelectorAll(".slide")].findIndex((s) => s.querySelector("iframe")) === i, i);

  await page.goto(`${base}/wkt/shorts`);
  await waitIndex(0);
  let s = await state();
  ok(s.count === 5 && s.frames === 1, `最初にショートが並び、再生の枠は1つだけ (${s.count}本)`);
  ok(searchCalls[0][0] === "#shorts" && searchCalls[0][1].type === "shorts", "最初は、ショートに絞って検索する(長い動画は入れない)");
  const q = new URL(s.src);
  ok(q.hostname === "www.youtubeeducation.com" && q.pathname === `/embed/${s.id}`, "Education の埋め込みで再生する");
  ok(q.searchParams.getAll("mute").join() === "1" && q.searchParams.getAll("autoplay").join() === "1" && q.searchParams.get("loop") === "1" && q.searchParams.get("playlist") === s.id && q.searchParams.get("embed_config") === '{"enc":"abc"}', "音を消して自動再生・くり返し。パラメーターは重ねない");
  await page.waitForFunction(() => document.querySelector(".slide .title").textContent.includes("題名"));
  ok((await page.locator(".slide .title").first().textContent()) === `題名 ${s.id} <b>&</b> #ねこ`, "題名は文字として出す");
  ok((await page.locator(".slide .channel").first().getAttribute("href")) === `/wkt/s?q=${encodeURIComponent("テストch")}`, "チャンネル名から検索できる");
  ok(page.url() === `${base}/wkt/shorts/${s.id}`, "アドレスが今の動画になる");
  const box = await page.locator(".stage").first().boundingBox();
  ok(box.width > 360 && box.height > 560, `スマホで大きく表示する (${Math.round(box.width)}×${Math.round(box.height)})`);

  await page.getByRole("button", { name: "次の動画" }).first().click();
  await waitIndex(1);
  ok((await state()).frames === 1, "▼で次へ。前の動画の枠は消える");
  await page.keyboard.press("ArrowUp");
  await waitIndex(0);
  ok(true, "↑キーで前へ");

  // 指のスワイプと、マウスのホイール(別サイトの枠の上で操作しても、次へ進むこと)
  const cdp = await ctx.newCDPSession(page);
  await page.waitForTimeout(800); // 前のスクロールが止まってから触る
  for (const [type, y] of [["touchStart", 600], ["touchMove", 500], ["touchMove", 350], ["touchMove", 200], ["touchEnd"]]) {
    await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: y ? [{ x: 195, y }] : [] });
    await page.waitForTimeout(30);
  }
  await waitIndex(1);
  ok(true, "動画の上を指で上へスワイプすると、次へ(1回で1本)");
  await page.waitForTimeout(500);
  await page.mouse.move(195, 420);
  await page.mouse.wheel(0, 600);
  await waitIndex(2);
  ok(true, "動画の上でマウスのホイールを回しても、次へ");
  await page.waitForTimeout(800);

  // どんどん続きが出る
  for (let i = 3; i <= 12; i++) { await page.keyboard.press("ArrowDown"); await waitIndex(i); }
  s = await state();
  ok(s.count >= 15 && s.frames === 1, `下へ進むほど続きが足される (13本目で ${s.count}本)`);
  ok(reelCalls.length >= 2, "続きは、今のショートの並びから取る");
  const ids = await page.locator(".slide").evaluateAll((els) => els.map((e) => e.dataset.id));
  ok(new Set(ids).size === ids.length, "同じ動画は2回出ない");

  // 音
  const frameOf = () => page.frames().find((f) => f.url().includes("/embed/" + s.id));
  await page.getByRole("button", { name: "🔇 音を出す" }).click();
  await frameOf().waitForFunction(() => msgs.length >= 2);
  const msgs = (await frameOf().evaluate(() => msgs)).map((m) => JSON.parse(m).func);
  ok(msgs.join() === "unMute,playVideo", "「音を出す」で、今の動画の音が出る");
  await page.keyboard.press("ArrowDown");
  await waitIndex(13);
  ok(new URL((await state()).src).searchParams.get("mute") === "0", "次の動画からは、音ありで始まる");

  await page.getByRole("combobox", { name: "再生方法" }).selectOption("nocookie");
  s = await state();
  ok(s.src.startsWith(`https://www.youtube-nocookie.com/embed/${s.id}?`) && s.frames === 1, "再生方法を nocookie に変えられる");

  await page.goto(`${base}/wkt/shorts/STARTVIDEO1`);
  await waitIndex(0);
  s = await state();
  ok(s.id === "STARTVIDEO1" && s.src.includes("nocookie") && reelCalls.at(-1) === "STARTVIDEO1", "指定した動画から始まり、続きはその動画の並び。再生方法は覚えている");

  // 並びが取れないとき(403) → 検索 → 予備
  reelDown = true;
  searchCalls.length = 0;
  let body = JSON.parse((await get("/wkt/shorts/api/feed?from=" + sid(1) + "&page=0")).body);
  ok(body.items.length >= 4 && searchCalls[0][0] === "#ねこ #shorts", "並びが取れないときは、今のショートのハッシュタグで検索する");
  searchDown = true;
  body = JSON.parse((await get("/wkt/shorts/api/feed?from=&page=1")).body);
  ok(body.items.map((v) => v.id).join() === "INVSHORT001", "検索も取れないときは予備を使う(長い動画は除く)");
  await page.route("**/wkt/shorts/api/feed**", (r) => r.fulfill({ status: 502, contentType: "application/json", body: '{"items":[]}' }));
  await page.goto(`${base}/wkt/shorts`);
  await page.getByRole("button", { name: "もう一度読み込む" }).waitFor();
  ok((await state()).count === 0, "どこからも取れないときは、そう表示する");
  searchDown = reelDown = false;
  await page.unroute("**/wkt/shorts/api/feed**");
  await page.getByRole("button", { name: "もう一度読み込む" }).click();
  await waitIndex(0);
  ok(true, "「もう一度読み込む」でやり直せる");

  ok((await get("/wkt/shorts/bad")).status === 400, "動画IDでないアドレスは断る");
  ok((await get("/wkt/shorts/api/info/bad")).status === 400, "情報のAPIも同じ");
  ok([301, 302, 401].includes((await get("/wkt/shorts", false)).status) && (await get("/wkt/shorts/api/feed", false)).status !== 200, "ログインが必要");
  const html = (await get("/wkt/shorts")).body;
  ok(!html.includes("wkt-winter.js") && !html.includes("wkt-theme.js"), "再生の画面には、季節の飾りを入れない");

  // 入口
  await page.goto(`${base}/wkt`);
  ok((await page.locator('a.quick-pill[href="/wkt/shorts"]').count()) === 1, "ホームに「ショート」のボタンがある");
  ok((await page.locator('#wktNav a[href="/wkt/shorts"]').count()) === 1, "メニューにもある");
  ok(/function renderShortCard[\s\S]{0,600}href="\/wkt\/shorts\/\$\{id\}"/.test(require("fs").readFileSync(path.join(root, "views/tube/channel.ejs"), "utf8")), "チャンネルのショートは、この画面で開く");
  ok(!errors.some((e) => e.includes("/wkt/shorts")), "ショート画面の script エラーが無い");

  await browser.close(); srv.close();
  console.log = out; console.log("shorts OK " + n);
  process.exit(0);
})().catch((e) => { process.stderr.write("NG: " + e.stack + "\n"); process.exit(1); });
