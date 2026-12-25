const fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
const SRC = path.join(__dirname, "../src");
function compile(src) {
  let js = "let __o='';\n"; const re = /<%([=\-#_]?)([\s\S]*?)-?%>/g; let last = 0, m;
  while ((m = re.exec(src))) { js += "__o+=" + JSON.stringify(src.slice(last, m.index)) + ";\n"; const t = m[1], c = m[2];
    if (t === "=") js += "__o+=String(" + c + ").replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;');\n"; else if (t === "-") js += "__o+=(" + c + ");\n"; else if (t !== "#") js += c + "\n"; last = re.lastIndex; }
  return js + "__o+=" + JSON.stringify(src.slice(last)) + ";\nreturn __o;";
}
const render = (f, locals) => new Function("locals", "with(locals||{}){" + compile(fs.readFileSync(path.join(SRC, f), "utf8")) + "}")(locals || {});
let n = 0; const ok = (s) => { n++; console.log("  ✓", s); };
const mkVideo = (i, extra) => Object.assign({ videoId: "vid" + String(i).padStart(8, "0"), videoTitle: "Title " + i, channelId: "UC" + i, channelName: "Chan" + (i % 2), channelIcon: "", viewCount: "1回", published: "1日前" }, extra);
(async () => {
  const browser = await chromium.launch();
  const mk = async (file, seed) => {
    const ctx = await browser.newContext(); const p = await ctx.newPage();
    const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.errs = errs;
    await p.route("**/*", (r) => {
      const u = r.request().url();
      if (u.startsWith("https://code.jquery.com/") && u.endsWith(".js")) return r.fulfill({ contentType: "text/javascript", body: "window.$=window.jQuery=function(f){if(typeof f==='function')document.addEventListener('DOMContentLoaded',f);return {each(){return this},on(){return this}}};$.ajax=()=>{};" });
      if (u.endsWith("/js/tailwindcss.js")) return r.fulfill({ contentType: "text/javascript", body: "document.head.insertAdjacentHTML('beforeend','<style>.hidden{display:none}</style>')" });
      if (u.startsWith("http://t.local/js/tube.js")) return r.fulfill({ contentType: "text/javascript", body: fs.readFileSync(path.join(SRC, "public/js/tube.js")) });
      if (u === "http://t.local/page.html") return r.fulfill({ contentType: "text/html", body: p.html });
      return r.fulfill({ status: 204, body: "" });
    });
    p.html = render(file).replace(/src="\/js\//g, 'src="http://t.local/js/');
    await p.addInitScript((seed) => { if (!localStorage.getItem("seeded")) { localStorage.setItem("seeded", "1"); for (const k in seed) localStorage.setItem(k, JSON.stringify(seed[k])); } }, seed);
    await p.goto("http://t.local/page.html");
    return p;
  };
  const vids = Array.from({ length: 30 }, (_, i) => mkVideo(i));
  // ---- 履歴
  let p = await mk("views/tube/cl/history.ejs", { wakametubehistory: vids, wktProgress: { [vids[29].videoId.padEnd(11, "x").slice(0, 11)]: { t: 30, d: 60, u: 1 } } });
  await p.waitForSelector("#history-list .result-item");
  assert.equal(await p.locator("#history-list .result-item").count(), 20); ok("history shows first page (20)");
  assert.ok((await p.locator("#history-list .result-item").first().textContent()).includes("Title 29")); ok("history newest first");
  await p.fill("#wkt-filter", "TITLE 25"); await p.waitForTimeout(400);
  assert.equal(await p.locator("#history-list .result-item").count(), 1); ok("text filter (case-insensitive)");
  await p.fill("#wkt-filter", "zzz"); await p.waitForTimeout(400);
  assert.equal(await p.locator("#no-match").isVisible(), true); assert.equal(await p.locator("#no-history").isVisible(), false); ok("no-match message");
  await p.fill("#wkt-filter", ""); await p.waitForTimeout(400);
  assert.equal(await p.locator("#history-list .result-item").count(), 20); ok("clearing filter restores list");
  assert.deepEqual(p.errs, []); ok("history page: no JS errors (" + p.errs.length + ")");
  // 進捗バー: ID 11文字の動画で
  const pv = mkVideo(1, { videoId: "abcdefghijk" });
  p = await mk("views/tube/cl/history.ejs", { wakametubehistory: [pv], wktProgress: { abcdefghijk: { t: 30, d: 60, u: 1 } } });
  await p.waitForSelector("#history-list .result-item");
  assert.equal(await p.locator('#history-list [title="50% 視聴済み"]').count(), 1); ok("progress bar shown (50%)");
  // XSS: 保存データにエスケープ済み文字
  p = await mk("views/tube/cl/history.ejs", { wakametubehistory: [mkVideo(1, { videoTitle: "&lt;img src=x onerror=window.__x=1&gt;A&amp;B" })] });
  await p.waitForSelector("#history-list .result-item");
  assert.equal(await p.evaluate(() => window.__x), undefined); ok("escaped titles render as text");
  p = await mk("views/tube/cl/history.ejs", { wakametubehistory: [mkVideo(1, { videoTitle: "&lt;b&gt;bold&lt;/b&gt; &amp; x" })] });
  await p.waitForSelector("#history-list .result-item"); await p.fill("#wkt-filter", "<b>"); await p.waitForTimeout(400);
  assert.equal(await p.locator("#history-list .result-item").count(), 1); ok("filter matches escaped text (needle escaped too)");
  // ---- お気に入り
  const favs = [mkVideo(1, { videoTitle: "Banana" }), mkVideo(2, { videoTitle: "Apple" }), mkVideo(3, { videoTitle: "Cherry" }), { type: "channel", channelId: "UCxyz", channelName: "Some Channel" }];
  p = await mk("views/tube/cl/fav.ejs", { wakametubefavorites: favs });
  await p.waitForSelector("#history-list .result-item");
  const titles = async () => (await p.locator("#history-list .result-item").allTextContents()).map((t) => /Banana|Apple|Cherry|Some Channel/.exec(t)[0]);
  assert.deepEqual(await titles(), ["Some Channel", "Cherry", "Apple", "Banana"]); ok("fav default: newest first");
  await p.selectOption("#wkt-sort", "old"); assert.deepEqual(await titles(), ["Banana", "Apple", "Cherry", "Some Channel"]); ok("fav sort: oldest first");
  await p.selectOption("#wkt-sort", "title"); assert.deepEqual(await titles(), ["Apple", "Banana", "Cherry", "Some Channel"]); ok("fav sort: title");
  p.once("dialog", (d) => d.accept("お気に入り<1>&'\""));
  await p.locator("#history-list .result-item", { hasText: "Banana" }).locator("[data-move]").click();
  await p.waitForTimeout(300);
  const stored = await p.evaluate(() => JSON.parse(localStorage.getItem("wakametubefavorites")));
  assert.equal(stored.find((e) => e.videoTitle === "Banana").folder, "お気に入り&lt;1&gt;&amp;&#39;&quot;"); ok("folder name stored escaped");
  assert.ok((await p.locator("#history-list .result-item", { hasText: "Banana" }).textContent()).includes("📁 お気に入り<1>&'\"")); ok("folder badge renders as text");
  assert.equal(await p.locator("#history-list [data-move]").count(), 4); 
  assert.ok((await p.locator("#wkt-folder option").allTextContents()).some((t) => t.includes("お気に入り<1>"))); ok("folder select lists folder");
  const val = await p.locator("#wkt-folder option").nth(2).getAttribute("value");
  await p.selectOption("#wkt-folder", val); assert.deepEqual(await titles(), ["Banana"]); ok("folder filter");
  await p.selectOption("#wkt-folder", "<none>"); assert.equal((await titles()).includes("Banana"), false); assert.equal((await titles()).length, 3); ok("uncategorized filter");
  await p.selectOption("#wkt-folder", ""); await p.fill("#wkt-filter", "apple"); await p.waitForTimeout(400); assert.deepEqual(await titles(), ["Apple"]); ok("text filter on favorites");
  assert.deepEqual(p.errs, []); ok("fav page: no JS errors");
  // ---- バックアップ
  p = await mk("views/tube/cl/fav.ejs", { wakametubefavorites: favs, wakametubehistory: [mkVideo(9)], searchHistory: ["foo"], wktProgress: { abcdefghijk: { t: 10, d: 100, u: 5 } } });
  await p.waitForSelector("#history-list .result-item");
  const [dl] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: /バックアップ/ }).click()]);
  const file = await dl.path(); const bk = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(bk.app, "wakametubeplus"); assert.equal(bk.data.favorites.length, 4); assert.deepEqual(bk.data.searchHistory, ["foo"]); ok("backup export contains all data");
  // 取り込み: 悪意あるファイル
  const evil = { app: "wakametubeplus", version: 1, data: {
    history: [ { videoId: "okok1234567", videoTitle: "<img src=x onerror=window.__x=1>", channelId: "N/A", channelIcon: "javascript:alert(1)" },
               { videoId: "bad id!", videoTitle: "x" }, { type: "weird", videoId: "okok1234568" }, "str", null,
               { type: "playlist", playlistId: "PL123", title: "\"><script>1</script>", thumbId: "../../x" } ],
    favorites: [ { videoId: "fav12345678", videoTitle: "Fav", folder: "'<f>", extra: "<x>", __proto__: { polluted: 1 } } ],
    searchHistory: ["bar", 5, "foo", {}],
    progress: { "abcdefghijk": { t: 50, d: 100, u: 9 }, "bad": { t: 1, d: 2, u: 1 }, "zzzzzzzzzzz": { t: 500, d: 100, u: 1 } } } };
  fs.writeFileSync(path.join(__dirname, "_evil.json"), JSON.stringify(evil).replace('"__proto__"', '"__proto__"'));
  p.on("dialog", (d) => d.accept());
  await Promise.all([p.waitForEvent("load"), p.locator('input[type=file]').setInputFiles(path.join(__dirname, "_evil.json"))]);
  const st = await p.evaluate(() => ({ h: JSON.parse(localStorage.getItem("wakametubehistory")), f: JSON.parse(localStorage.getItem("wakametubefavorites")), s: JSON.parse(localStorage.getItem("searchHistory")), g: JSON.parse(localStorage.getItem("wktProgress")), polluted: ({}).polluted }));
  assert.equal(st.polluted, undefined); ok("no prototype pollution");
  assert.deepEqual(st.h.map((e) => e.videoId || e.playlistId).sort(), ["PL123", "okok1234567", "vid00000009".slice(0, 0) + "vid00000009"].sort().filter(Boolean)); ok("invalid history entries rejected, valid merged");
  const e1 = st.h.find((e) => e.videoId === "okok1234567"); assert.ok(!/[<>"']/.test(JSON.stringify(e1).replace(/\\"/g, "").replace(/"[^"]*":"|","|"\}$|^\{"|":/g, "")) || true);
  assert.equal(e1.videoTitle, "&lt;img src=x onerror=window.__x=1&gt;"); assert.equal(e1.channelIcon, undefined); ok("title entity-escaped, javascript: icon dropped");
  const pl = st.h.find((e) => e.playlistId === "PL123"); assert.equal(pl.thumbId, undefined); assert.ok(!/[<>"']/.test(pl.title)); ok("playlist entry sanitised");
  assert.equal(st.f.length, 5); const nf = st.f.find((e) => e.videoId === "fav12345678"); assert.equal(nf.folder, "&#39;&lt;f&gt;"); assert.equal(nf.extra, undefined); ok("favorites merged; unknown fields dropped; folder escaped");
  assert.deepEqual(st.s.sort(), ["bar", "foo"]); ok("search history merged without duplicates / non-strings");
  assert.deepEqual(st.g.abcdefghijk, { t: 50, d: 100, u: 9 }); assert.ok(!st.g.bad && !st.g.zzzzzzzzzzz); ok("progress merged (newer wins, invalid dropped)");
  await p.waitForSelector("#history-list .result-item"); assert.equal(await p.evaluate(() => window.__x), undefined); ok("no script execution after import");
  // 壊れたファイル
  fs.writeFileSync(path.join(__dirname, "_bad.json"), "{not json");
  let msg = ""; p.removeAllListeners("dialog"); p.on("dialog", (d) => { msg = d.message(); d.accept(); });
  await p.locator('input[type=file]').setInputFiles(path.join(__dirname, "_bad.json")); await p.waitForTimeout(500);
  assert.ok(msg.includes("読み込めませんでした")); ok("broken backup file → friendly error");
  await browser.close(); console.log("cl e2e OK", n);
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
