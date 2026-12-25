// 使いやすさの機能(ver.1.9.0)を、実ブラウザで確認する。
//   ・概要欄の時刻をクリック → その位置へ移動 (通常 / Edu / nocookie)
//   ・「位置をコピー」 → クリップボードのリンクで、その位置から再生できる
//   ・Edu / nocookie の ?t= (開始位置)
//   ・メディアキー・ロック画面用のタイトル (Media Session)
//   ・ホームの「続きから見る」
// 本物の server.js を起動し、YouTube などの取得は偽物にする(動画は tests/fx/good.webm)。外部通信なし。
// 使い方: node comfort-e2e.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), fs = require("fs"), http = require("http"), assert = require("assert");
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); process.stdout.write("  ✓ " + m + "\n"); };

process.env.SESSION_SECRET = "x".repeat(40);
const chat = require.resolve(path.join(root, "server/chat/index.js"));
require.cache[chat] = { id: chat, filename: chat, loaded: true, exports: { get: () => ({ closed: "test" }) } };
const out = console.log; console.log = console.error = console.warn = () => {};
const axios = require(require.resolve("axios", { paths: [root] }));
axios.get = async () => { throw new Error("offline"); };
const wk = require(path.join(root, "server/wakame.js")), yt = require(path.join(root, "server/youtube.js"));
let videoUrl;
const { groupAudio } = require(path.join(root, "server/audio-lang.js"));
const LANG_ID = "LANGUAGE001";
wk.getYouTube = async (id) => ({
  streamUrls: [{ url: videoUrl, name: "360p", container: "統合" }],
  audioUrls: id !== LANG_ID ? [] : groupAudio(["acont=dubbed:lang=en", "acont=original:lang=ja"].map((x) => ({ url: videoUrl + "?xtags=" + encodeURIComponent(x), name: "130kbps", container: "webm" }))),
});
yt.infoGet = async () => ({
  primary_info: { title: { text: "テスト用の動画タイトル" } },
  secondary_info: { owner: { author: { id: "UCabcdefghij", name: "テストチャンネル", thumbnails: [{ url: "/none.png" }] } },
    description: { text: "説明文のテストです。\n0:30 はじまり\n0:45 つづき\nhttps://example.com/" } },
  watch_next_feed: [],
});
const app = require(path.join(root, "server.js"));
const token = require(path.join(root, "server/auth.js")).createSessionToken();

(async () => {
  const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(s.address().port)));
  // 動画(範囲指定つき)
  const buf = fs.readFileSync(path.join(__dirname, "fx/good.webm"));
  const vsrv = http.createServer((q, s) => {
    const r = q.headers.range;
    if (r) { const m = /bytes=(\d+)-(\d*)/.exec(r); const a = +m[1], b = m[2] ? +m[2] : buf.length - 1; s.writeHead(206, { "Content-Type": "video/webm", "Content-Range": `bytes ${a}-${b}/${buf.length}`, "Accept-Ranges": "bytes", "Content-Length": b - a + 1 }); return s.end(buf.slice(a, b + 1)); }
    s.writeHead(200, { "Content-Type": "video/webm", "Accept-Ranges": "bytes", "Content-Length": buf.length }); s.end(buf);
  });
  videoUrl = "http://127.0.0.1:" + (await listen(vsrv)) + "/good.webm";
  const srv = http.createServer(app);
  const base = "http://127.0.0.1:" + (await listen(srv));
  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const ID = "AAAAAAAAAAA";
  const newCtx = async (seed) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    await ctx.addCookies([{ name: "wkt_session", value: token, url: base }]);
    await ctx.addInitScript((seed) => {
      try { localStorage.setItem("tutorialCompleted", "true"); for (const k in seed) localStorage.setItem(k, JSON.stringify(seed[k])); } catch (e) { /* 保存できなければ何もしない */ }
    }, seed || {});
    const jq = fs.existsSync("/usr/share/javascript/jquery/jquery.min.js") ? fs.readFileSync("/usr/share/javascript/jquery/jquery.min.js", "utf8") : "";
    await ctx.route((u) => !u.href.startsWith("http://127.0.0.1"), (r) => {
      const u = r.request().url();
      if (jq && /jquery-3[^/]*\.js$/.test(u)) return r.fulfill({ status: 200, contentType: "text/javascript", body: jq });
      if (/jquery-ui\.js$/.test(u)) return r.fulfill({ status: 200, contentType: "text/javascript", body: "jQuery.fn.autocomplete=function(){return this};jQuery.fn.draggable=function(){return this};" });
      return r.fulfill({ status: 204, body: "" });
    });
    await ctx.route("**/wkt/back/vi/**", (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#888"/></svg>' }));
    return ctx;
  };
  const cur = (page) => page.evaluate(() => document.getElementById("video").currentTime);
  try {
    // ---------- 通常再生 ----------
    let ctx = await newCtx(), page = await ctx.newPage();
    await page.goto(`${base}/wkt/watch/${ID}`);
    await page.waitForFunction(() => document.getElementById("video").readyState >= 1);
    const links = await page.locator("a[data-wkt-seek]").evaluateAll((as) => as.map((a) => [a.getAttribute("data-wkt-seek"), a.textContent, a.getAttribute("href")]));
    ok(JSON.stringify(links) === JSON.stringify([["30", "0:30", "?t=30"], ["45", "0:45", "?t=45"]]), "概要欄の時刻が、リンクになっている");
    ok(await page.locator("#videoDescription a[href^='https://example.com']").count() === 1, "URL のリンクは、今までどおり");
    await page.locator("a[data-wkt-seek='30']").first().click();
    await page.waitForFunction(() => Math.abs(document.getElementById("video").currentTime - 30) < 1.5);
    ok(page.url() === `${base}/wkt/watch/${ID}`, "時刻をクリックしても、ページは開き直さない");
    ok(await page.evaluate(() => !document.getElementById("video").paused), "移動したあと、再生される");
    await page.locator("a[data-wkt-seek='45']").first().click();
    await page.waitForFunction(() => Math.abs(document.getElementById("video").currentTime - 45) < 1.5);
    ok(true, "別の時刻にも続けて移動できる");

    // 位置のリンクをコピー
    await page.evaluate(() => { const v = document.getElementById("video"); v.pause(); v.currentTime = 12.7; });
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: /位置をコピー/ }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    ok(copied === `${base}/wkt/watch/${ID}?t=12`, "「位置をコピー」で、いまの位置(秒)つきのリンクがコピーされる: " + copied);

    // ver.1.9.2: コマ送り・「/」・スリープタイマー
    await page.evaluate(() => document.activeElement && document.activeElement.blur()); // 座標で押すと、メニューの項目に当たることがある
    await page.keyboard.press(".");
    await page.waitForTimeout(300);
    ok(Math.abs((await cur(page)) - (12.7 + 1 / 30)) < 0.02, "「.」で1コマ進む");
    await page.keyboard.press("/");
    ok(await page.evaluate(() => document.activeElement.id === "searchbox" && document.activeElement.value === ""), "「/」で検索欄へ移る");
    await page.evaluate(() => document.activeElement.blur());
    const sleep = page.getByRole("combobox", { name: "スリープタイマー" });
    await page.clock.install();
    await page.evaluate(() => { const v = document.getElementById("video"); v.currentTime = 12.7; return v.play(); });
    await sleep.selectOption("15");
    await page.clock.fastForward("15:02");
    await page.waitForFunction(() => document.getElementById("video").paused);
    ok((await sleep.inputValue()) === "", "15分たつと一時停止して、タイマーは解除される");
    await page.evaluate(() => { document.getElementById("video").loop = true; });
    await sleep.selectOption("end");
    ok(await page.evaluate(() => !document.getElementById("video").loop), "「終わりで停止」の間は、ループを切る");
    await page.evaluate(() => { const v = document.getElementById("video"); v.currentTime = v.duration - 0.3; return v.play(); });
    await page.waitForFunction(() => document.getElementById("video").ended);
    await page.clock.fastForward(8000);
    ok(page.url() === `${base}/wkt/watch/${ID}`, "終わっても、次の動画へ進まない");
    await page.evaluate(() => { const v = document.getElementById("video"); v.pause(); v.currentTime = 12.7; });
    await page.waitForTimeout(300);

    // 音声の言語分け (ver.1.9.3)
    const lp = await ctx.newPage();
    await lp.goto(`${base}/wkt/watch/${LANG_ID}`);
    for (const id of ["audioSelect", "dlAudioSelect"]) {
      const g = await lp.locator(`#${id} optgroup`).evaluateAll((gs) => gs.map((x) => [x.label, x.children.length]));
      ok(JSON.stringify(g) === JSON.stringify([["日本語（オリジナル）", 1], ["英語（吹き替え）", 1]]), `#${id} が言語ごとに分かれる: ${JSON.stringify(g)}`);
    }
    await lp.evaluate(() => { const s = document.getElementById("audioSelect"); s.selectedIndex = 1; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await lp.getByText("いまの画質では音声が切り替わりません").waitFor();
    ok(true, "統合の画質で言語を変えると、切り替わらないことを知らせる");
    await lp.close();

    // Media Session
    const ms = await page.evaluate(() => { const m = navigator.mediaSession.metadata; return m && { title: m.title, artist: m.artist, art: m.artwork[0].src }; });
    ok(ms && ms.title === "テスト用の動画タイトル" && ms.artist === "テストチャンネル" && ms.art === `${base}/wkt/back/vi/${ID}/hqdefault.jpg`, "メディアキー・ロック画面用のタイトル・投稿者・画像が入る");

    // コピーしたリンクを開くと、その位置から始まる
    const p2 = await ctx.newPage();
    await p2.goto(copied);
    await p2.waitForFunction(() => Math.abs(document.getElementById("video").currentTime - 12) < 1.5);
    ok(true, "コピーしたリンクを開くと、その位置から再生が始まる");
    ok((await p2.locator("body").innerText()).includes("指定された位置"), "共有リンクで開いたときの案内は「前回の続き」ではなく「指定された位置」");
    await ctx.close();

    // ---------- Edu / nocookie ----------
    for (const [mode, host] of [["edu", "youtubeeducation.com"], ["nocookie", "youtube-nocookie.com"]]) {
      ctx = await newCtx(); page = await ctx.newPage();
      await page.goto(`${base}/wkt/yt/${mode}/${ID}`);
      const src0 = await page.locator(".iframe-container iframe").getAttribute("src");
      ok(src0.includes(host) && !/[?&]start=/.test(src0), mode + ": ?t= が無ければ、最初から");
      ok(await page.locator("a[data-wkt-seek]").count() === 2, mode + ": 概要欄の時刻がリンクになっている");
      await page.locator("a[data-wkt-seek='30']").first().click();
      await page.waitForFunction(() => /[?&]start=30(&|$)/.test(document.querySelector(".iframe-container iframe").src));
      ok(page.url() === `${base}/wkt/yt/${mode}/${ID}`, mode + ": 埋め込みAPIが使えないときは、プレーヤーを読み込み直して、その位置から始める");
      await page.getByRole("button", { name: /位置をコピー/ }).click();
      const c = await page.evaluate(() => navigator.clipboard.readText());
      ok(c === `${base}/wkt/yt/${mode}/${ID}?t=30`, mode + ": 「位置をコピー」のリンク: " + c);
      for (const [q, want] of [["?t=90", /[?&]start=90(&|$)/], ["?t=1m30s", /[?&]start=90(&|$)/], ["?t=abc", /^((?![?&]start=).)*$/], ["?t=99999999", /^((?![?&]start=).)*$/]]) {
        await page.goto(`${base}/wkt/yt/${mode}/${ID}${q}`);
        ok(want.test(await page.locator(".iframe-container iframe").getAttribute("src")), `${mode}: ${q} の開始位置`);
      }
      await ctx.close();
    }

    // ---------- ホームの「続きから見る」 ----------
    const entry = (id, t, c) => ({ videoId: id, videoTitle: t, channelName: c, channelId: "UCabcdefghij" });
    const seed = {
      wakametubehistory: [entry("AAAAAAAAAA1", "新しい &amp; 動画", "チャンネルA"), entry("AAAAAAAAAA2", "古い動画", "チャンネルB"), entry("AAAAAAAAAA3", "見終わった動画", "C"), entry("AAAAAAAAAA4", "<img src=x onerror=alert(1)>", "D")],
      wktProgress: { AAAAAAAAAA1: { t: 600, d: 1200, u: 2000 }, AAAAAAAAAA2: { t: 125, d: 500, u: 1000 }, AAAAAAAAAA3: { t: 595, d: 600, u: 3000 } },
    };
    ctx = await newCtx(seed); page = await ctx.newPage();
    const dialogs = []; page.on("dialog", (d) => { dialogs.push(d.message()); d.dismiss(); });
    await page.goto(`${base}/wkt`);
    await page.locator("#resumeGrid a").first().waitFor();
    const cards = await page.locator("#resumeGrid a").evaluateAll((as) => as.map((a) => [a.getAttribute("href"), a.querySelector("p").textContent, a.querySelectorAll("p")[1].textContent, a.querySelector("span").textContent, a.querySelector(".bg-red-600").style.width]));
    ok(JSON.stringify(cards) === JSON.stringify([[`/wkt/watch/AAAAAAAAAA1?t=600`, "新しい & 動画", "チャンネルA", "10:00 / 20:00", "50%"], [`/wkt/watch/AAAAAAAAAA2?t=125`, "古い動画", "チャンネルB", "2:05 / 8:20", "25%"]]),
      "「続きから見る」に、途中の動画が新しい順に出る(見終わりは出ない・タイトルの記号は元の文字に戻る): " + JSON.stringify(cards));
    ok(await page.locator("#resumeSec").isVisible(), "データがあるとき、見出しが出る");
    ok(dialogs.length === 0 && await page.locator("#resumeGrid img[src='x']").count() === 0, "履歴に HTML が入っていても、実行されない");
    await page.evaluate(() => localStorage.setItem("secretMode", "off")); // ホームのリンクは、シークレットモードがONだと別タブで開く(既存の動き)
    await page.getByRole("button", { name: /続きから見るから消す/ }).nth(1).click();
    ok(await page.locator("#resumeGrid a").count() === 1 && await page.evaluate(() => !("AAAAAAAAAA2" in JSON.parse(localStorage.wktProgress))), "✕ で、その1件だけ続きから消える");
    await page.locator("#resumeGrid a").first().click();
    await page.waitForURL(/watch\/AAAAAAAAAA1\?t=600/);
    await page.waitForSelector("#video");
    ok(true, "カードを押すと、その位置から再生するリンクへ進む");
    await ctx.close();
    ctx = await newCtx({ wakametubehistory: seed.wakametubehistory }); page = await ctx.newPage();
    await page.goto(`${base}/wkt`);
    await page.waitForTimeout(500);
    ok(!(await page.locator("#resumeSec").isVisible()), "続きのある動画が無いときは、見出しごと出さない");
    await ctx.close();
  } finally { await browser.close(); srv.closeAllConnections(); srv.close(); vsrv.close(); }
  out("comfort e2e OK " + n);
  process.exit(0);
})().catch((e) => { out("NG:", (e && e.message) || e); process.exit(1); });
