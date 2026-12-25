// ツール「Choco-Abema」(ver.1.8.1)を、実ブラウザ(Chromium)で確かめる。
//   - ツール一覧の「プロキシ」欄のカード → /tools/abema へ行ける
//   - ABEMA_URL 設定あり: 「開く」を押すと、新しいタブで設定したURLの一番上が開く(同じタブは動かない)
//   - ABEMA_URL 設定なし: 手順の案内だけが出て、開くボタンは無い
//   - どちらも「戻る」で /tools に戻れる
// 外のサイトには実際に接続しない(Choco-Abema の公開先は、ブラウザ側で偽の応答に差し替える)。
// 使い方: node abema-e2e.js [実行用フォルダ。既定 ../run (node_modules・playwright あり)]
"use strict";
const path = require("path"), assert = require("assert"), http = require("http");
const RUN = path.resolve(process.argv[2] || "../run");
const { chromium } = require("playwright"); // 他のe2eテストと同じく、グローバルに入っている playwright を使う
const express = require(path.join(RUN, "node_modules", "express"));
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); console.log("  ✓", m); };

const app = express();
app.set("view engine", "ejs"); app.set("views", path.join(RUN, "views"));
app.use(express.static(path.join(RUN, "public")));
app.use("/tools", require(path.join(RUN, "routes/tools.js")));

(async () => {
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch();
  const saved = process.env.ABEMA_URL;
  try {
    const ctx = await browser.newContext({ viewport: { width: 900, height: 900 } });
    const external = [];
    await ctx.route("https://my-abema.example.com/**", (r) => { external.push(r.request().url()); r.fulfill({ status: 200, contentType: "text/html", body: "<title>fake choco</title><h1>fake</h1>" }); });

    // --- 設定なし ---
    delete process.env.ABEMA_URL;
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", (e) => errs.push(e.message));
    await page.goto(base + "/tools");
    const card = page.locator('a[href="/tools/abema"]');
    ok(await card.count() === 1, "ツール一覧に Choco-Abema のカード(リンク)が1つある");
    await card.click();
    await page.waitForURL("**/tools/abema");
    ok(await page.locator("#abemaSetup").isVisible(), "設定なし: 手順の案内が見える");
    ok(await page.locator("#abemaOpen").count() === 0, "設定なし: 開くボタンは無い");
    ok(await page.locator("#abemaNotes").isVisible(), "設定なし: 注意書きが見える");
    await page.locator("a.back-button").click();
    await page.waitForURL("**/tools");
    ok(/\/tools\/?$/.test(page.url()), "戻るで /tools に戻る");

    // --- 設定あり ---
    process.env.ABEMA_URL = "https://my-abema.example.com/whatever";
    await page.goto(base + "/tools/abema");
    ok(await page.locator("#abemaReady").isVisible() && await page.locator("#abemaSetup").count() === 0, "設定あり: 「開く」の案内が見える(手順は出ない)");
    ok((await page.locator("#abemaHost").innerText()) === "https://my-abema.example.com", "設定したURL(パスなし)が表示される");
    const before = page.url();
    const [popup] = await Promise.all([ctx.waitForEvent("page"), page.locator("#abemaOpen").click()]);
    await popup.waitForLoadState();
    ok(popup.url() === "https://my-abema.example.com/", "新しいタブで、Choco-Abema の一番上が開く");
    ok(page.url() === before, "元のタブは動かない");
    ok(await popup.evaluate(() => window.opener === null), "開いたタブから、このサイトへは触れない(opener が無い)");
    ok(external.length >= 1 && external.every((u) => u.startsWith("https://my-abema.example.com/")), "外への接続は、設定したURLだけ");
    ok(errs.length === 0, "画面のJavaScriptエラーは無い: " + errs.join(" | "));
    await popup.close();

    // 狭い画面(スマホ幅)でも、ボタンと注意書きが画面の中に収まる
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(base + "/tools/abema");
    const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    ok(!over, "スマホ幅(360px)でも横にはみ出さない");
    ok(await page.locator("#abemaOpen").isVisible(), "スマホ幅でも「開く」ボタンが見える");

    console.log("abema-e2e OK " + n);
  } finally {
    if (saved === undefined) delete process.env.ABEMA_URL; else process.env.ABEMA_URL = saved;
    await browser.close(); server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
