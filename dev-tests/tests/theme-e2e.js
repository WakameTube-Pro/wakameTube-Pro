// ライト / ダーク切り替えの確認(実ブラウザ)。
//  ・切り替えボタンの動き(押す順番・保存・別タブ・自動・ちらつかないこと・dark: との連動)
//  ・主な画面を、ライト/ダークの両方で開き、文字と背景の色の差(コントラスト)を測る
//    (ライトで、ダークより読みにくい文字が増えていないこと)
// 本物の server.js を起動し、YouTube などの取得は偽物にする。外部通信なし。
// 使い方: node theme-e2e.js [実行用ディレクトリ。既定 ../run]   画面の画像も見たいとき: SHOTS=/tmp/shots node theme-e2e.js
"use strict";
const path = require("path"), fs = require("fs"), assert = require("assert");
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] || "../run");
const SHOTS = process.env.SHOTS;
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); if (process.env.VERBOSE) process.stdout.write("  ✓ " + m + "\n"); };

process.env.SESSION_SECRET = "x".repeat(40);
const chat = require.resolve(path.join(root, "server/chat/index.js"));
require.cache[chat] = { id: chat, filename: chat, loaded: true, exports: { get: () => ({ closed: "test" }) } };
const out = console.log; console.log = console.error = console.warn = () => {};
const axios = require(require.resolve("axios", { paths: [root] }));
axios.get = async () => { throw new Error("offline"); };
const wk = require(path.join(root, "server/wakame.js")), yt = require(path.join(root, "server/youtube.js"));
wk.getYouTube = async (id) => {
  if (id.startsWith("BBBB")) throw new Error("取得失敗のテスト");
  return { streamUrls: [{ url: "http://127.0.0.1:1/v.mp4", name: "360p", container: "統合" }], audioUrls: [] };
};
yt.infoGet = async () => ({
  primary_info: { title: { text: "テスト用の動画タイトル" }, view_count: { short_view_count: { text: "1.2万 回視聴" } }, published: { text: "2026/12/01" } },
  secondary_info: { owner: { author: { id: "UCabcdefghij", name: "テストチャンネル", thumbnails: [{ url: "/none.png" }] }, subscriber_count: { text: "3.4万人" } },
    description: { text: "説明文のテストです。\n0:30 はじまり\n1:05:09 おわり\nhttps://example.com/" } },
  watch_next_feed: [],
});
const app = require(path.join(root, "server.js"));
const token = require(path.join(root, "server/auth.js")).createSessionToken();
const SEED = {
  wakametubehistory: [1, 2, 3].map((i) => ({ videoId: "AAAAAAAAA0" + i, videoTitle: "履歴の動画 " + i, channelName: "テストチャンネル", channelId: "UCabcdefghij", viewCount: "1.2万 回視聴", published: "1日前" })),
  wktProgress: { AAAAAAAAA01: { t: 300, d: 900, u: 3000 }, AAAAAAAAA02: { t: 60, d: 600, u: 2000 }, AAAAAAAAA03: { t: 500, d: 800, u: 1000 } },
  wakametubefavorites: [1, 2].map((i) => ({ videoId: "AAAAAAAAA1" + i, videoTitle: "お気に入りの動画 " + i, channelName: "テストチャンネル", channelId: "UCabcdefghij" })),
};
// [表示名, パス, ログイン(省略=する)]
const PAGES = [
  ["ホーム", "/wkt"], ["動画(通常)", "/wkt/watch/AAAAAAAAAAA"], ["動画(Edu)", "/wkt/yt/edu/AAAAAAAAAAA"], ["動画(nocookie)", "/wkt/yt/nocookie/AAAAAAAAAAA"],
  ["取得失敗", "/wkt/watch/BBBBBBBBBBB"], ["お気に入り", "/wkt/cl/fav"], ["閲覧履歴", "/wkt/cl/history"], ["検索履歴", "/wkt/cl/shistory"],
  ["ログイン", "/login", false], ["ツール一覧", "/tools"], ["埋め込みツール", "/tools/emb?id=ume"], ["ヘルプ", "/blog/b/wkthelp"],
  ["稼働状況", "/blog/b/stats"], ["ゲーム一覧", "/game"], ["ゲーム(tw)", "/game/tw"], ["音楽", "/wakams"], ["音楽お気に入り", "/wakams/f"], ["アプリ一覧", "/app"], ["存在しないページ", "/no-such-page"],
];
for (const f of fs.readdirSync(path.join(root, "views/tools/tool"))) PAGES.push(["ツール: " + f.replace(/\.ejs$/, ""), "/tools/tool/" + f.replace(/\.ejs$/, "")]);

// 画面の中の文字と背景の色の差を測る(WCAG のコントラスト比)。測れないもの(画像・グラデーションの上・動画)は数えない
const SCAN = () => {
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const bgOf = (el) => {
    const layers = [];
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage !== "none") return null;
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
      if (cs.position === "fixed" && !layers.length && e === el) { /* 固定要素は、そのまま上へ */ }
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    return base;
  };
  const bad = []; let total = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (!t.nodeValue.trim()) continue;
    const el = t.parentElement;
    if (!el || seen.has(el) || /^(SCRIPT|STYLE|NOSCRIPT|OPTION)$/.test(el.tagName)) continue;
    seen.add(el);
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) < 0.3) continue;
    let hidden = false;
    for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) === 0 || e.hidden) { hidden = true; break; } }
    if (hidden || el.closest("video, iframe, canvas, [aria-hidden=true]")) continue;
    const fg = parse(cs.color), bg = bgOf(el);
    if (!fg || !bg) continue;
    const f = over(fg, bg), L1 = lum(f), L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    total++;
    if (ratio < 3) bad.push({ ratio: Math.round(ratio * 100) / 100, text: t.nodeValue.trim().slice(0, 24), el: el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : "") });
  }
  return { total, bad };
};

(async () => {
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = "http://127.0.0.1:" + srv.address().port;
  const browser = await chromium.launch();
  const newCtx = async (pref, extra = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...extra });
    await ctx.addCookies([{ name: "wkt_session", value: token, url: base }]);
    await ctx.addInitScript(([seed, pref]) => {
      try {
        if (!localStorage.getItem("__seeded")) { for (const k in seed) localStorage.setItem(k, JSON.stringify(seed[k])); localStorage.setItem("__seeded", "1"); }
        if (pref && !localStorage.getItem("wktTheme")) localStorage.setItem("wktTheme", pref);
        localStorage.setItem("tutorialCompleted", "true");
      } catch (e) { /* 保存できない画面では、何もしない */ }
    }, [SEED, pref]);
    // 外部の通信は止めるが、jQuery だけは本物を渡す(画面の JavaScript が動くように)。jQuery UI は、使う関数だけの代わり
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
  const report = [];
  try {
    // ---------- 1. 切り替えボタン ----------
    {
      const ctx = await newCtx(null);
      const page = await ctx.newPage();
      await page.goto(base + "/wkt/watch/AAAAAAAAAAA");
      const attr = () => page.evaluate(() => [document.documentElement.dataset.wktTheme, document.documentElement.dataset.wktThemePref, document.documentElement.classList.contains("dark")]);
      ok(JSON.stringify(await attr()) === JSON.stringify(["dark", "dark", true]), "初めてのときは、今までどおりダーク");
      const btn = page.locator(".wkt-hdr .wkt-theme-btn");
      await btn.waitFor();
      ok(/ダーク/.test(await btn.getAttribute("title")) && /ライト/.test(await btn.getAttribute("title")), "ボタンに、いまの設定と次の設定が書いてある");
      await btn.click();
      ok(JSON.stringify(await attr()) === JSON.stringify(["light", "light", false]), "1回押すとライト(dark クラスは外れる)");
      ok((await page.evaluate(() => localStorage.getItem("wktTheme"))) === "light", "選んだ設定を覚える");
      ok((await page.locator("body").evaluate((e) => getComputedStyle(e).backgroundColor)) !== "rgb(17, 24, 39)", "ライトでは、背景が暗い色のままではない");
      await btn.click();
      ok((await attr())[1] === "auto", "もう1回押すと自動");
      await btn.click();
      ok((await attr())[1] === "dark", "もう1回押すとダークに戻る");
      await page.emulateMedia({ colorScheme: "light" }); await btn.click(); await btn.click(); // ダーク→ライト→自動
      ok(JSON.stringify(await attr()) === JSON.stringify(["light", "auto", false]), "自動のとき、端末がライトならライト");
      await page.emulateMedia({ colorScheme: "dark" });
      await page.waitForFunction(() => document.documentElement.dataset.wktTheme === "dark");
      ok(true, "自動のとき、端末の設定が変わるとすぐ追いかける");
      // 別のタブ
      const page2 = await ctx.newPage(); await page2.goto(base + "/wkt/watch/AAAAAAAAAAA");
      await page2.evaluate(() => window.wktTheme.set("light"));
      await page.waitForFunction(() => document.documentElement.dataset.wktTheme === "light");
      ok(true, "別のタブで切り替えても、開いているタブに伝わる");
      // 読み込み中にダークが見えない(ライトを選んだあと、最初の描画前から light)
      const page3 = await ctx.newPage();
      await page3.addInitScript(() => { document.addEventListener("readystatechange", () => { if (!window.__first) window.__first = document.documentElement.dataset.wktTheme; }); });
      await page3.goto(base + "/wkt/cl/fav");
      ok((await page3.evaluate(() => window.__first)) === "light", "ライトを選んだあとは、読み込みの最初から light (ダークが一瞬見えない)");
      await ctx.close();
    }
    // ---------- 2. dark: との連動 / 対象外の画面 ----------
    {
      const ctx = await newCtx("light");
      const page = await ctx.newPage();
      await page.goto(base + "/login");
      ok((await page.evaluate(() => document.documentElement.classList.contains("dark"))) === false, "ログイン画面(dark: を使う画面)も、ライトでは dark クラスが外れる");
      ok((await page.locator("body").evaluate((e) => getComputedStyle(e).backgroundColor)) === "rgb(243, 244, 246)", "ログイン画面の背景が明るい");
      ok((await page.locator(".wkt-theme-btn").count()) === 1, "ログイン画面にも切り替えボタンがある");
      const gameId = fs.readdirSync(path.join(root, "views/game/games"))[0].replace(/\.ejs$/, "");
      for (const p of ["/wkt", "/tools", "/wkt/cl/history"]) {
        await page.goto(base + p);
        ok((await page.locator(".wkt-theme-btn").count()) === 1, p + " にも切り替えボタンがある(1つだけ)");
      }
      for (const p of ["/game/games/" + gameId]) {
        const r = await page.goto(base + p).catch(() => null);
        ok(!r || !(await r.text()).includes("wkt-theme.js"), p + " は、切り替えの対象にしない");
      }
      await ctx.close();
    }
    // ---------- 3. 画面ごとの色の差(コントラスト) ----------
    for (const theme of ["dark", "light"]) {
      const ctx = await newCtx(theme);
      for (const [name, p, login] of PAGES) {
        const page = await ctx.newPage();
        const errors = []; page.on("pageerror", (e) => errors.push(e.message));
        const res = await page.goto(base + p, { waitUntil: "load" }).catch((e) => ({ status: () => 0, err: e }));
        await page.waitForTimeout(700);
        const got = await page.evaluate(SCAN).catch(() => ({ total: 0, bad: [] }));
        report.push({ theme, name, p, status: res.status(), total: got.total, bad: got.bad, errors });
        if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${theme}_${String(report.length).padStart(3, "0")}_${name.replace(/[^\w\u3040-\u9fff]+/g, "_")}.png`) }); }
        await page.close();
      }
      await ctx.close();
    }
    // ---------- 4. スマホの幅: ボタンを足しても、ヘッダーが崩れず、横に はみ出さない ----------
    for (const theme of ["dark", "light"]) {
      const ctx = await newCtx(theme, { viewport: { width: 390, height: 800 } });
      for (const [name, p] of [["ホーム", "/wkt"], ["動画(通常)", "/wkt/watch/AAAAAAAAAAA"], ["閲覧履歴", "/wkt/cl/history"], ["ログイン", "/login"], ["ツール一覧", "/tools"]]) {
        const page = await ctx.newPage();
        await page.goto(base + p); await page.waitForTimeout(500);
        const m = await page.evaluate(() => {
          const b = document.querySelector(".wkt-theme-btn"), r = b && b.getBoundingClientRect();
          return { overflow: document.documentElement.scrollWidth - window.innerWidth, btn: r && [Math.round(r.left), Math.round(r.right), Math.round(r.width)], vis: !!r && r.width > 0 && r.right <= window.innerWidth && r.left >= 0 };
        });
        if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `mobile_${theme}_${name.replace(/[^\w\u3040-\u9fff]+/g, "_")}.png`) }); }
        ok(m.vis, `スマホ(${theme}) ${name}: 切り替えボタンが画面の中に収まっている ${JSON.stringify(m.btn)}`);
        ok(m.overflow <= 1, `スマホ(${theme}) ${name}: 横にはみ出さない (${m.overflow}px)`);
        await page.close();
      }
      await ctx.close();
    }
  } finally { await browser.close(); srv.close(); }

  // 結果: ライトで、ダークよりも読みにくい文字が増えた画面
  let worse = 0;
  for (const l of report.filter((r) => r.theme === "light")) {
    const d = report.find((r) => r.theme === "dark" && r.p === l.p);
    const darkBad = new Set(d.bad.map((b) => b.text));
    const extra = l.bad.filter((b) => !darkBad.has(b.text));
    if (process.env.VERBOSE || extra.length) out(`${extra.length ? "✗" : "✓"} ${l.name} (${l.p}) status=${l.status} 文字${l.total} ライトで読みにくい${l.bad.length}/ダーク${d.bad.length}` + (extra.length ? "\n     " + extra.slice(0, 8).map((b) => `${b.ratio} 「${b.text}」 ${b.el}`).join("\n     ") : ""));
    worse += extra.length ? 1 : 0;
  }
  const errs = report.filter((r) => r.errors.length);
  if (errs.length && process.env.VERBOSE) for (const r of errs) out("JSエラー", r.theme, r.name, r.errors[0]);
  assert.strictEqual(worse, 0, `ライトのほうが読みにくい画面が ${worse} あります`);
  n++;
  out("theme e2e OK " + n);
  process.exit(0);
})().catch((e) => { out("NG:", (e && e.message) || e); process.exit(1); });
