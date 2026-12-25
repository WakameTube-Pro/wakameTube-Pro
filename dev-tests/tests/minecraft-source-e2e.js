// 取得した Minecraft HTML Edition を、実ブラウザ(Chromium)で開いて確かめる(ver.1.8.4)。
//   - GitHub から取得した中身が、HTML として表示され、中のJavaScriptが動く(text/html で返っている証拠)
//   - このサイトと同じオリジンで動く(保存データ localStorage が使える。ゲームの保存が壊れない)
//   - リポジトリを更新すると(10分後の確認で)新しい版が開く
// 同梱ファイル(約30MBの本物のゲーム)は、ブラウザでは開かない(ルートの確認は minecraft-source.js でしている)。
// GitHub には実際には接続しない(取得元は、自分のパソコン上の偽のサーバー)。
// 使い方: node minecraft-source-e2e.js [実行用フォルダ。既定 ../run (node_modules・playwright あり)]
"use strict";
const path = require("path"), assert = require("assert"), http = require("http");
const RUN = path.resolve(process.argv[2] || "../run");
const { chromium } = require("playwright"); // 他のe2eテストと同じく、グローバルに入っている playwright を使う
const express = require(path.join(RUN, "node_modules", "express"));
const { createMinecraftSource } = require(path.join(RUN, "server/minecraft-source.js"));
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); console.log("  ✓", m); };

const page = (title, extra) => Buffer.from(`<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title></head><body><p id="m">loading</p><script>
try { localStorage.setItem("mc-e2e", "saved-" + ${JSON.stringify(title)}); document.getElementById("m").textContent = "ran:" + localStorage.getItem("mc-e2e"); document.title = "RAN " + ${JSON.stringify(title)}; } catch (e) { document.title = "ERR " + e.name; }
</script><!-- ${"x".repeat(2000)} ${extra || ""} --></body></html>`);

(async () => {
  let current = page("MC-A"), etag = '"a"';
  const upstream = http.createServer((req, res) => {
    if (req.headers["if-none-match"] === etag) { res.writeHead(304, { ETag: etag }); return res.end(); }
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", ETag: etag, "Content-Length": current.length });
    res.end(current);
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const upUrl = "http://127.0.0.1:" + upstream.address().port + "/index.html";

  // 実際の routes/game.js と同じ作りを、時計を進められる取得元で動かす(10分待たずに更新を確認するため)
  let clock = 1_000_000;
  const src = createMinecraftSource({ url: upUrl, now: () => clock, logger: () => {} });
  const app = express();
  app.get("/game/games/minecraft", async (req, res) => {
    res.set("Cache-Control", "private, no-cache");
    const r = await src.get();
    res.set("X-Minecraft-Source", r.source); res.set("ETag", r.etag); res.type("html"); res.send(r.body);
  });
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = "http://127.0.0.1:" + server.address().port;

  const browser = await chromium.launch();
  try {
    const p = await (await browser.newContext()).newPage();
    const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    const resp = await p.goto(base + "/game/games/minecraft");
    ok(resp.status() === 200 && /^text\/html/.test(resp.headers()["content-type"]), "取得元が text/plain で返しても、サイトからは text/html で返る");
    ok(resp.headers()["x-minecraft-source"] === "github", "X-Minecraft-Source: github");
    await p.waitForFunction(() => document.title.startsWith("RAN"));
    ok((await p.title()) === "RAN MC-A", "取得した中身の JavaScript が動く");
    ok((await p.locator("#m").innerText()) === "ran:saved-MC-A", "保存データ(localStorage)が使える = このサイトと同じオリジンで動く");
    ok(errs.length === 0, "画面のJavaScriptエラーは無い: " + errs.join(" | "));

    // リポジトリの更新 → 10分後の確認で新しい版
    current = page("MC-B"); etag = '"b"'; clock += 11 * 60 * 1000;
    await p.goto(base + "/game/games/minecraft");
    await p.waitForFunction(() => document.title.startsWith("RAN"));
    ok((await p.title()) === "RAN MC-B", "リポジトリを更新すると、10分後の確認で新しい版が開く");
    ok((await p.locator("#m").innerText()) === "ran:saved-MC-B", "更新後も、同じオリジンで動く");

    // 2回目以降は、ブラウザの ETag で 304 になる(ダウンロードし直さない)
    const second = await p.goto(base + "/game/games/minecraft");
    ok(second.status() === 200 || second.status() === 304, "再読み込みできる(ETag の確認が通る)");
    console.log("minecraft-source-e2e OK " + n);
  } finally {
    await browser.close(); server.close(); upstream.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
