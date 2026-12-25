const fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
const SRC = path.join(__dirname, "../src");
function compile(src) {
  let js = "let __o='';\n"; const re = /<%([=\-#_]?)([\s\S]*?)-?%>/g; let last = 0, m;
  while ((m = re.exec(src))) { js += "__o+=" + JSON.stringify(src.slice(last, m.index)) + ";\n"; const t = m[1], c = m[2];
    if (t === "=") js += "__o+=String(" + c + ").replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;').replace(/'/g,'&#39;');\n"; else if (t === "-") js += "__o+=(" + c + ");\n"; else if (t !== "#") js += c + "\n"; last = re.lastIndex; }
  return js + "__o+=" + JSON.stringify(src.slice(last)) + ";\nreturn __o;";
}
// EJS の include と同じく、親の変数 + 渡した変数 で部品を描画する
function render(f, locals) {
  const l = Object.assign({}, locals);
  l.include = (name, data) => render(path.join(path.dirname(f), name + ".ejs"), Object.assign({}, l, data));
  return new Function("locals", "with(locals||{}){" + compile(fs.readFileSync(path.join(SRC, f), "utf8")) + "}")(l);
}
let n = 0; const ok = (s) => { n++; console.log("  ✓", s); };
const vid = (i, extra) => Object.assign({ type: "Video", id: "v" + String(i).padStart(10, "0"), title: { text: "Title " + i }, author: { id: "UC" + i, name: "Chan " + i, thumbnails: [] }, duration: { text: "1:23" }, view_count: { text: "1回視聴" }, published: { text: "1日前" } }, extra);
const pl = (i) => ({ type: "Playlist", id: "PL" + i, title: { text: "PL " + i }, author: { id: "UCp" + i, name: "pa" }, video_count: { text: "3" }, first_videos: [] });
const ch = (i) => ({ type: "Channel", author: { id: "UCch" + i, name: "Channel " + i, thumbnails: [{ url: "https://yt3.ggpht.com/x" }] } });
const pageItems = (k, size = 6) => Array.from({ length: size }, (_, i) => vid(k * 100 + i));

(async () => {
  // ---- 描画 (サーバー側) ----
  const base = { res: { results: pageItems(0) }, query: "q", page: 1, filters: {} };
  let h = render("views/tube/search.ejs", Object.assign({ next: "a".repeat(32) }, base));
  assert.ok(h.includes('id="moreArea"') && h.includes('data-next="' + "a".repeat(32) + '"')); ok("moreArea has the token");
  assert.ok(h.includes('href="/wkt/s?q=q&p=2"')); ok("fallback link still points to the next page");
  assert.equal((h.match(/data-key="Video:/g) || []).length, 6); ok("cards carry data-key");
  h = render("views/tube/search.ejs", Object.assign({}, base, { page: 10, next: "" }));
  assert.ok(!h.includes('id="moreArea"')); ok("page 10 and no continuation → no button");
  h = render("views/tube/search.ejs", Object.assign({}, base, { page: 3, next: "" }));
  assert.ok(h.includes('id="moreArea"') && h.includes('data-next=""') && h.includes("&p=4")); ok("no token → plain link to next page");
  h = render("views/tube/search.ejs", Object.assign({}, base, { page: 10, next: "b".repeat(32) }));
  assert.ok(h.includes('id="moreArea"')); ok("page 10 with a continuation still shows the button");
  h = render("views/tube/search.ejs", { res: { results: pageItems(0) }, query: "q" , page: 1, filters: { type: "video", sort: "view_count" }, next: "a".repeat(32) });
  assert.ok(h.includes("&p=2&amp;type=video&amp;sort=view_count")); ok("filters carried into fallback link");
  const cards = render("views/tube/search-cards.ejs", { results: [vid(1), pl(1), ch(1), { type: "Shelf" }] });
  assert.ok(cards.includes('data-key="Video:v0000000001"') && cards.includes('data-key="Playlist:PL1"') && cards.includes('data-key="Channel:UCch1"')); ok("partial: three card kinds keyed");
  const evil = render("views/tube/search-cards.ejs", { results: [vid(2, { title: { text: '<img src=x onerror=window.__x=1>' } })] });
  assert.ok(!evil.includes("<img src=x onerror")); ok("partial escapes titles");
  const Q = "</script><script>window.__q=1</script>'\\\"";
  h = render("views/tube/search.ejs", Object.assign({}, base, { query: Q, next: "" }));
  const mq = /<script id="wktSearchQuery" type="application\/json">(.*?)<\/script>/.exec(h);
  assert.equal(JSON.parse(mq[1]), Q); assert.ok(!h.includes("<script>window.__q=1")); ok("query embedded as JSON safely");

  // ---- ブラウザ ----
  const browser = await chromium.launch();
  async function mkPage({ pages, viewport = { width: 1280, height: 720 }, noIO = false, delay = 0, failWith = null, first = pageItems(0), query = "q", pageNo = 1 }) {
    const ctx = await browser.newContext({ viewport }); const p = await ctx.newPage();
    const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.errs = errs;
    p.reqs = []; p.navs = [];
    // トークン: t<i> = pages[i] を返す。返すときの next は t<i+1> (最後は空)
    await p.route("**/*", async (r) => {
      const u = r.request().url();
      if (u.startsWith("https://code.jquery.com/") && u.endsWith(".js")) return r.fulfill({ contentType: "text/javascript", body: "window.$=window.jQuery=function(f){if(typeof f==='function')document.addEventListener('DOMContentLoaded',f);return {each(){return this},on(){return this}}};$.ajax=()=>{};" });
      if (u.endsWith("/js/tailwindcss.js")) return r.fulfill({ contentType: "text/javascript", body: "document.head.insertAdjacentHTML('beforeend','<style>.hidden{display:none}[hidden]{display:none}</style>')" });
      if (u.startsWith("http://t.local/js/tube.js")) return r.fulfill({ contentType: "text/javascript", body: fs.readFileSync(path.join(SRC, "public/js/tube.js")) });
      if (u === "http://t.local/page.html") return r.fulfill({ contentType: "text/html", body: p.html });
      const url = new URL(u);
      if (url.pathname === "/wkt/back/search/more") {
        const t = url.searchParams.get("t"); p.reqs.push(t);
        if (delay) await new Promise((res) => setTimeout(res, delay));
        if (failWith) return r.fulfill({ status: failWith, contentType: "application/json", body: JSON.stringify({ error: "x" }) });
        const i = Number(/^t(\d+)$/.exec(t)[1]);
        const items = pages[i]; if (!items) return r.fulfill({ status: 410, body: "{}" });
        const html = render("views/tube/search-cards.ejs", { results: items });
        return r.fulfill({ contentType: "application/json", body: JSON.stringify({ html, next: pages[i + 1] ? "t" + (i + 1) : "", count: items.length }) });
      }
      if (url.pathname === "/wkt/s") { p.navs.push(url.search); return r.fulfill({ contentType: "text/html", body: "<title>next</title>navigated" }); }
      return r.fulfill({ status: 204, body: "" });
    });
    p.html = render("views/tube/search.ejs", { res: { results: first }, query, page: pageNo, filters: {}, next: pages.length ? "t0" : "" }).replace(/src="\/js\//g, 'src="http://t.local/js/');
    if (noIO) await p.addInitScript(() => { delete window.IntersectionObserver; });
    await p.goto("http://t.local/page.html");
    return p;
  };
  const cardCount = (p) => p.locator("#searchGrid .result-item").count();
  const dupe = vid(1); // 1ページ目と同じ動画 (重複して返ってくる想定)
  const dupeFirst = pageItems(0);

  // 1) ボタンで読み込み (自動読み込みなし)
  let pages = [[dupeFirst[0], vid(101), vid(102), pl(1), ch(1), vid(103)], [vid(201), vid(202)], []];
  pages[2] = [vid(301, { title: { text: '<img src=x onerror=window.__x=1>' } })];
  let p = await mkPage({ pages, noIO: true });
  await p.evaluate(() => { window.__marker = 42; });
  assert.equal(await cardCount(p), 6);
  await p.click("#moreBtn");
  await p.waitForFunction(() => document.querySelectorAll("#searchGrid .result-item").length === 11);
  assert.equal(await p.evaluate(() => window.__marker), 42); ok("click appends cards without reloading the page");
  assert.equal(await p.locator('#searchGrid [data-key="Video:' + dupeFirst[0].id + '"]').count(), 1); ok("duplicate card not added twice (client-side dedupe)");
  assert.equal((await p.textContent("#resultCount")).trim(), "(9件)"); ok("count updated: 6 videos + 3 new = 9");
  assert.ok((await p.textContent("#moreStatus")).includes("5件を追加しました")); ok("status says how many were added");
  assert.equal(p.reqs.join(), "t0"); ok("first request uses the token from the page");
  await p.click("#moreBtn"); await p.waitForFunction(() => document.querySelectorAll("#searchGrid .result-item").length === 13);
  assert.equal(p.reqs.join(), "t0,t1"); ok("second click uses the next token");
  await p.click("#moreBtn"); await p.waitForFunction(() => document.querySelectorAll("#searchGrid .result-item").length === 14);
  assert.equal(await p.evaluate(() => window.__x || 0), 0); ok("XSS in appended card is escaped");
  assert.equal(await p.locator("#moreBtn").isVisible(), false);
  assert.ok((await p.textContent("#moreStatus")).includes("これ以上の結果はありません")); ok("end: button hidden, 'no more' message");
  assert.deepEqual(p.errs, []); ok("no JS errors");
  // 検索履歴に検索語が入る
  const hist = await p.evaluate(() => JSON.parse(localStorage.getItem("searchHistory"))); assert.deepEqual(hist, ["q"]); ok("search history saved from JSON query");

  // 2) 連打: 同時に1回だけ
  pages = Array.from({ length: 8 }, (_, k) => pageItems(k + 1));
  p = await mkPage({ pages, noIO: true, delay: 400 });
  await p.click("#moreBtn"); await p.click("#moreBtn", { force: true }).catch(() => {}); await p.click("#moreBtn", { force: true }).catch(() => {});
  await p.waitForFunction(() => document.querySelectorAll("#searchGrid .result-item").length === 12);
  await p.waitForTimeout(600);
  assert.equal(p.reqs.length, 1); ok("rapid clicks send a single request");
  assert.equal(await cardCount(p), 12);

  // 3) 自動読み込み: 縦に長い画面 → 連続5回で止まる。ボタンを押すと、また自動が使える
  p = await mkPage({ pages: Array.from({ length: 20 }, (_, k) => pageItems(k + 1, 3)), viewport: { width: 1280, height: 9000 } });
  await p.waitForFunction(() => document.getElementById("moreStatus").textContent.includes("続きはボタンを押してください"));
  await p.waitForTimeout(500);
  assert.equal(p.reqs.length, 5); ok("auto-load stops after 5 consecutive loads");
  assert.equal(await p.locator("#moreBtn").isVisible(), true);
  await p.click("#moreBtn");
  await p.waitForFunction(() => document.getElementById("moreStatus").textContent.includes("続きはボタンを押してください") && window.__w !== 1, null, { timeout: 5000 }).catch(() => {});
  await p.waitForTimeout(1200);
  assert.equal(p.reqs.length, 11); ok("after a click, auto-load works again (1 click + 5 auto = 11 total)");
  assert.equal(await cardCount(p), 6 + 11 * 3); ok("cards = first 6 + 11 loads × 3");

  // 4) 通常の画面: ボタンが遠いと自動では読み込まない。スクロールして近づくと読み込む
  p = await mkPage({ pages: Array.from({ length: 20 }, (_, k) => pageItems(k + 1, 6)), viewport: { width: 1280, height: 600 } });
  await p.waitForTimeout(1500);
  const settled = p.reqs.length; assert.ok(settled >= 0 && settled < 5, "settled=" + settled);
  const before = await cardCount(p);
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await p.waitForTimeout(1200);
  assert.ok(p.reqs.length > settled, "scrolling near the button triggers a load: " + settled + " → " + p.reqs.length);
  ok("auto-load when the button gets within ~800px (first settled at " + settled + " requests, then " + p.reqs.length + " after scrolling)");
  assert.ok((await cardCount(p)) > before);

  // 5) 期限切れ (410) → ボタンが「ページを読み込み直す」リンクになる
  p = await mkPage({ pages: [pageItems(1)], noIO: true, failWith: 410 });
  await p.click("#moreBtn");
  await p.waitForFunction(() => document.getElementById("moreBtn").textContent.includes("有効期限が切れました"));
  assert.equal(await cardCount(p), 6); ok("410: message shown, cards untouched");
  await p.click("#moreBtn"); await p.waitForFunction(() => document.body.textContent.includes("navigated"));
  assert.deepEqual(p.navs, ["?q=q&p=2"]); ok("410: next click navigates to the &p= fallback URL");

  // 6) 取得失敗 (502) も同様
  p = await mkPage({ pages: [pageItems(1)], noIO: true, failWith: 502 });
  await p.click("#moreBtn");
  await p.waitForFunction(() => document.getElementById("moreBtn").textContent.includes("読み込めませんでした"));
  await p.click("#moreBtn"); await p.waitForFunction(() => document.body.textContent.includes("navigated"));
  assert.deepEqual(p.navs, ["?q=q&p=2"]); ok("502: falls back to a plain link");

  // 7) 合言葉が無い (JS 有効でも) → 普通のリンクとして動く
  p = await mkPage({ pages: [], noIO: false, pageNo: 2 });
  await p.click("#moreBtn"); await p.waitForFunction(() => document.body.textContent.includes("navigated"));
  assert.deepEqual(p.navs, ["?q=q&p=3"]); assert.equal(p.reqs.length, 0); ok("no token: plain link, no fetch");

  // 8) 絞り込み・文字を含む検索語でも、フォールバックのURLが壊れない
  p = await mkPage({ pages: [], noIO: true, query: "a&b=c d" });
  const href = await p.getAttribute("#moreBtn", "href"); assert.equal(href, "/wkt/s?q=a%26b%3Dc%20d&p=2"); ok("fallback href URL-encodes the query");

  await browser.close();
  console.log("search e2e OK", n);
})().catch((e) => { console.error(e); process.exit(1); });
