// 再生方法の設定画面に足した設定欄(public/js/wkt-prefs.js)を、実際のブラウザ(Chromium)で操作して確かめる。
// 画面の作りは home.ejs / watch.ejs などと同じ (ラジオ playbackMode・保存ボタン #saveButton / #saveSettings・入れ物 #wktPrefsMount)。
// 使い方: NODE_PATH=$(npm root -g) node prefs-e2e.js [ソースのパス。既定 ../src]
"use strict";
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
const SRC = path.resolve(process.argv[2] || "../src");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); }; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };

const DEFAULT = ["invidious", "acethinker", "freemake", "siawaseok", "rapidapi", "min-tube2-api"];
const NAMES = { invidious: "Invidious API + Zernio API", acethinker: "AceThinker API", freemake: "Freemake API", siawaseok: "SiaTube API（ライブ対応）", rapidapi: "Rapid API", "min-tube2-api": "MIN-Tube2 API" };

// ?btn=saveButton|saveSettings  ?restore=edu (ページ側が、読み込みのあとで Cookie から選択を復元するまねをする)
const harness = (q) => {
  const btn = q.get("btn") === "saveSettings" ? "saveSettings" : "saveButton";
  const restore = q.get("restore") || "";
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>harness</title>
<script src="/js/wkt-prefs.js" defer></script></head><body style="margin:0;padding:8px;background:#111;color:#eee;font-family:sans-serif">
<form id="settingsForm">
<label><input type="radio" name="playbackMode" value="normal" checked> 通常</label>
<label><input type="radio" name="playbackMode" value="edu"> Education</label>
<label><input type="radio" name="playbackMode" value="nocookie"> Nocookie</label>
<div id="wktPrefsMount"></div>
<button type="button" id="${btn}">保存</button>
</form>
<script>
// ページ側の保存処理のまね: 押された時点の Cookie を覚えて、playbackMode を書く (本物は、このあと別のページへ移る)
window.__atSave = null;
document.getElementById("${btn}").addEventListener("click", function () {
  window.__atSave = document.cookie;
  var mode = document.querySelector('input[name=playbackMode]:checked').value;
  document.cookie = "playbackMode=" + mode + "; path=/; max-age=31536000";
});
// ページ側の「Cookie から選択を復元」のまね (change は起きない)
${restore ? `window.addEventListener("DOMContentLoaded", function () { document.querySelector('input[value="${restore}"]').checked = true; });` : ""}
</script></body></html>`;
};

const srv = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(harness(u.searchParams)); }
  if (u.pathname === "/js/wkt-prefs.js") { res.writeHead(200, { "content-type": "application/javascript; charset=utf-8" }); return res.end(fs.readFileSync(path.join(SRC, "public/js/wkt-prefs.js"))); }
  res.writeHead(404); res.end();
});

async function rows(page) { return page.$$eval("#wktPrefs ol li", (lis) => lis.map((li) => li.querySelector('button[data-move="up"]').getAttribute("data-id"))); }
async function cookies(ctx) { const o = {}; for (const c of await ctx.cookies()) o[c.name] = c.value; return o; }

(async () => {
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + srv.address().port;
  const browser = await chromium.launch();
  try {
    // ---- 1. はじめの状態
    let ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } }); let page = await ctx.newPage();
    const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(base + "/");
    ok(await page.isVisible("#wktPrefs"), "「通常」のとき設定欄が見える");
    eq(await rows(page), DEFAULT, "はじめは既定の順");
    eq(await page.$$eval("#wktPrefs ol li > span:nth-child(2)", (s) => s.map((x) => x.firstChild.textContent)), DEFAULT.map((d) => NAMES[d]), "サーバーの表示名");
    ok((await page.textContent("#wktPrefs ol li:first-child")).includes("最初に試す"), "先頭に「最初に試す」");
    eq(await page.$$eval("#wktPrefs ol li", (l) => l.filter((li) => li.textContent.includes("最初に試す")).length), 1, "「最初に試す」は1つだけ");
    ok(await page.isDisabled('#wktPrefs li:first-child button[data-move="up"]'), "先頭の ↑ は押せない");
    ok(await page.isDisabled('#wktPrefs li:last-child button[data-move="down"]'), "末尾の ↓ は押せない");
    eq(await page.inputValue("#wktQuality"), "auto", "画質ははじめ おまかせ");
    eq(await page.$$eval("#wktQuality option", (o) => o.map((x) => x.value)), ["auto", "best", "1080", "720", "480", "360", "240", "144"], "画質の選択肢");

    // ---- 2. 「通常」以外では隠す
    await page.check('input[value="edu"]'); ok(!(await page.isVisible("#wktPrefs")), "Educationでは隠れる");
    await page.check('input[value="nocookie"]'); ok(!(await page.isVisible("#wktPrefs")), "Nocookieでも隠れる");
    await page.check('input[value="normal"]'); ok(await page.isVisible("#wktPrefs"), "通常に戻すと出る");

    // ---- 3. 並べ替え
    await page.click('button[aria-label="Freemake API を上へ"]');
    eq(await rows(page), ["invidious", "freemake", "acethinker", "siawaseok", "rapidapi", "min-tube2-api"], "freemake を1つ上へ");
    eq(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute("aria-label")), "Freemake API を上へ", "押したボタンにフォーカスが残る");
    await page.click('button[aria-label="SiaTube API（ライブ対応） を上へ"]');
    await page.click('button[aria-label="SiaTube API（ライブ対応） を上へ"]');
    await page.click('button[aria-label="SiaTube API（ライブ対応） を上へ"]');
    eq(await rows(page), ["siawaseok", "invidious", "freemake", "acethinker", "rapidapi", "min-tube2-api"], "siawaseok を先頭へ");
    ok((await page.textContent("#wktPrefs ol li:first-child")).includes("最初に試す"), "「最初に試す」が先頭に移る");
    ok(await page.isDisabled('#wktPrefs li:first-child button[data-move="up"]'), "先頭の ↑ は押せない (移動後)");
    // キーボードで ↓
    await page.focus('button[aria-label="Rapid API を下へ"]'); await page.keyboard.press("Enter");
    eq(await rows(page), ["siawaseok", "invidious", "freemake", "acethinker", "min-tube2-api", "rapidapi"], "キーボード(Enter)でも動く");
    await page.focus('button[aria-label="Rapid API を上へ"]'); await page.keyboard.press("Space");
    eq(await rows(page), ["siawaseok", "invidious", "freemake", "acethinker", "rapidapi", "min-tube2-api"], "キーボード(Space)でも動く");
    await page.selectOption("#wktQuality", "720");

    // ---- 4. 保存を押す前は、何も書かれていない
    let c = await cookies(ctx);
    ok(!("wktServers" in c) && !("wktQuality" in c), "保存の前は Cookie を書かない");

    // ---- 5. 保存: ページ側の保存処理より先に書かれる
    await page.click("#saveButton");
    c = await cookies(ctx);
    eq(c.wktServers, "siawaseok.invidious.freemake.acethinker.rapidapi.min-tube2-api", "優先順位の Cookie");
    eq(c.wktQuality, "720", "画質の Cookie");
    ok(/wktServers=siawaseok/.test(await page.evaluate(() => window.__atSave)), "ページ側の保存処理が動く時点で、もう書かれている");
    ok(/wktQuality=720/.test(await page.evaluate(() => window.__atSave)), "画質も同様");
    eq(c.playbackMode, "normal", "ページ側の playbackMode も書かれる");

    // ---- 6. 開き直すと復元される
    await page.reload();
    eq(await rows(page), ["siawaseok", "invidious", "freemake", "acethinker", "rapidapi", "min-tube2-api"], "再読み込みで順番が戻る");
    eq(await page.inputValue("#wktQuality"), "720", "画質も戻る");

    // ---- 7. 保存せずに並べ替えただけなら、Cookie はそのまま
    await page.click('button[aria-label="Rapid API を上へ"]');
    await page.reload();
    eq(await rows(page), ["siawaseok", "invidious", "freemake", "acethinker", "rapidapi", "min-tube2-api"], "保存していない変更は残らない");

    // ---- 8. 初期設定に戻す → 保存すると Cookie は消える
    await page.click('button[aria-label="Freemake API を上へ"]');
    await page.click("#wktPrefsReset");
    eq(await rows(page), DEFAULT, "「初期設定に戻す」で既定の順"); eq(await page.inputValue("#wktQuality"), "auto", "画質も おまかせ");
    await page.click("#saveButton"); c = await cookies(ctx);
    ok(!("wktServers" in c) && !("wktQuality" in c), "既定のまま保存すると Cookie は作らない(消える)");

    // ---- 9. 一度変えてから既定の並びに戻して保存しても、Cookie は消える
    await page.click('button[aria-label="Freemake API を上へ"]'); await page.click("#saveButton");
    ok("wktServers" in (await cookies(ctx)), "変えて保存 → Cookie あり");
    await page.click('button[aria-label="Freemake API を下へ"]'); await page.click("#saveButton");
    ok(!("wktServers" in (await cookies(ctx))), "既定の並びに戻して保存 → Cookie なし");

    // ---- 10. Education を選んで保存しても、画面の状態は書く(隠れているだけ)。壊れない
    await page.check('input[value="edu"]'); await page.click("#saveButton");
    eq((await cookies(ctx)).playbackMode, "edu", "Edu を保存できる");
    eq(errors, [], "ページのエラーなし");
    await ctx.close();

    // ---- 11. 壊れた Cookie が入っていても、画面は正しい状態で開く
    ctx = await browser.newContext(); page = await ctx.newPage();
    await ctx.addCookies([{ name: "wktServers", value: "bogus.rapidapi.rapidapi.EVIL", url: base }, { name: "wktQuality", value: "zzz", url: base }]);
    await page.goto(base + "/");
    eq(await rows(page), ["rapidapi", "invidious", "acethinker", "freemake", "siawaseok", "min-tube2-api"], "壊れた値は無視して、残りを既定の順で足す");
    eq(await page.inputValue("#wktQuality"), "auto", "壊れた画質は おまかせ");
    await ctx.close();

    // ---- 12. 保存ボタンの id が #saveSettings のページ(動画ページ・エラー画面・Edu・Nocookie)でも同じ
    ctx = await browser.newContext(); page = await ctx.newPage();
    await page.goto(base + "/?btn=saveSettings");
    await page.click('button[aria-label="MIN-Tube2 API を上へ"]'); await page.selectOption("#wktQuality", "best"); await page.click("#saveSettings");
    c = await cookies(ctx);
    eq(c.wktServers, "invidious.acethinker.freemake.siawaseok.min-tube2-api.rapidapi", "#saveSettings でも保存"); eq(c.wktQuality, "best", "best");
    await ctx.close();

    // ---- 13. ページ側が、読み込みの後に選択(edu)を復元しても、設定欄は隠れる (change は起きない)
    ctx = await browser.newContext(); page = await ctx.newPage();
    await page.goto(base + "/?restore=edu");
    await page.waitForLoadState("load"); await page.waitForTimeout(100);
    ok(!(await page.isVisible("#wktPrefs")), "復元された edu では隠れる");
    await ctx.close();

    // ---- 14. 狭い画面(スマホ)でも横にはみ出さない
    ctx = await browser.newContext({ viewport: { width: 320, height: 700 } }); page = await ctx.newPage();
    await page.goto(base + "/");
    const over = await page.evaluate(() => { const r = document.getElementById("wktPrefs"); return { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, rw: r.getBoundingClientRect().right }; });
    ok(over.sw <= over.cw && over.rw <= over.cw, "320px幅でも横にはみ出さない " + JSON.stringify(over));
    const small = await page.$$eval("#wktPrefs button", (bs) => bs.map((b) => b.getBoundingClientRect()).filter((r) => r.width < 40 || r.height < 34).length);
    eq(small, 0, "ボタンは指で押せる大きさ");
    await ctx.close();
  } finally { await browser.close(); srv.close(); }
  console.log("prefs-e2e OK " + n);
  process.exit(0);
})().catch((e) => { console.log("NG:", e && e.stack || e); process.exit(1); });
