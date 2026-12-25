// server/theme.js (ライト/ダーク切り替えを、画面へ自動で入れる仕組み)の確認。ブラウザは使わない。
// 使い方: node theme-inject.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http"), assert = require("assert");
const root = path.resolve(process.argv[2] || "../run");
const express = require(require.resolve("express", { paths: [root] }));
const theme = require(path.join(root, "server/theme.js"));
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m); };

const TW = '<script src="/js/tailwindcss.js"></script>';
const countOf = (s, sub) => s.split(sub).length - 1;

// ---- inject ----
let h = theme.inject(`<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>t</title>${TW}</head><body></body></html>`);
ok(h.indexOf("/js/wkt-theme.js") < h.indexOf("<meta charset"), "切り替えの script は <head> の先頭(描画の前)に入る");
ok(h.includes('<link rel="stylesheet" href="/css/wkt-theme.css">'), "CSS も入る");
ok(h.indexOf(TW) < h.indexOf('darkMode:"class"') && h.indexOf('darkMode:"class"') < h.indexOf("</head>"), "dark: をクラスで切り替える設定は、Tailwind の script の「あと」に入る");
ok(countOf(h, "/js/wkt-theme.js") === 1 && countOf(h, "wkt-theme.css") === 1, "それぞれ1回だけ");
eq(theme.inject(h), h, "2回目は何もしない(二重に入れない)");
ok(/^<html[^>]*><script src="\/js\/wkt-theme.js">/.test(theme.inject(`<html lang="ja">${TW}<body></body>`)), "<head> が無い画面(関連動画の枠など)は、<html> の直後に入る");
ok(theme.inject(`${TW}<p>x</p>`).startsWith('<script src="/js/wkt-theme.js">'), "<html> も無ければ、先頭に入る");
const plain = "<html><head></head><body>Tailwind を使わない画面</body></html>";
eq(theme.inject(plain), plain, "Tailwind を使わない画面には入れない");
eq(theme.inject(undefined), undefined, "文字でないものは、そのまま返す");
ok(theme.inject(`<html><head><script src='/js/tailwindcss.js' defer></script></head></html>`).includes('darkMode:"class"'), "属性の並び・引用符が違っても見つける");
ok(theme.inject(`<html><head>${TW}</head><body>$&$1$'</body></html>`).includes("$&$1$'"), "本文に $ があっても壊さない");

// ---- どの画面を対象にするか ----
for (const v of ["tube/watch.ejs", "tube/home", "/tools/emb.ejs", "home/login.ejs", "error.ejs", "tube/back/next.ejs", "blog/wkthelp.ejs"]) ok(theme.themed(v), v + " は対象");
for (const v of ["other/xerox/home.ejs", "/other/wista/src", "tools/solidcraft.ejs", "tools/abema", "game/games/foo.ejs", "sandbox/page", "chat/index.ejs", "home/index.ejs", "tube/back/comment.ejs"]) ok(!theme.themed(v), v + " は対象外");

// ---- res.render の包み方(4通りの呼び方) ----
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wkt-theme-"));
  fs.mkdirSync(path.join(dir, "other"));
  const page = `<html><head>${TW}</head><body><%= typeof msg === "undefined" ? "なし" : msg %></body></html>`;
  fs.writeFileSync(path.join(dir, "p.ejs"), page);
  fs.writeFileSync(path.join(dir, "other/p.ejs"), page);
  fs.writeFileSync(path.join(dir, "bad.ejs"), "<% throw new Error('壊れた画面'); %>");
  const app = express();
  app.set("view engine", "ejs"); app.set("views", dir);
  app.use(theme.middleware);
  app.get("/a", (req, res) => res.render("p"));
  app.get("/b", (req, res) => res.render("p", { msg: "データ" }));
  app.get("/c", (req, res) => res.render("p", (err, html) => res.type("text/plain").send("CB:" + (err ? "ERR" : html))));
  app.get("/d", (req, res) => res.render("p", { msg: "データ" }, (err, html) => res.type("text/plain").send("CB:" + (err ? "ERR" : html))));
  app.get("/e", (req, res) => res.render("other/p"));
  app.get("/f", (req, res) => res.render("bad"));
  app.get("/g", (req, res) => res.render("bad", {}, (err) => res.type("text/plain").send("CB:" + (err ? "ERR:" + (err.message.includes("壊れた画面") ? "壊れた画面" : err.message) : "OK"))));
  app.use((err, req, res, next) => res.status(500).send("HANDLED"));
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const get = async (p) => { const r = await fetch("http://127.0.0.1:" + srv.address().port + p); return { status: r.status, type: r.headers.get("content-type"), body: await r.text() }; };
  try {
    let r = await get("/a"); ok(r.status === 200 && /text\/html/.test(r.type) && r.body.includes("wkt-theme.js") && r.body.includes("なし"), "render(view)");
    r = await get("/b"); ok(r.body.includes("wkt-theme.js") && r.body.includes("データ"), "render(view, data)");
    r = await get("/c"); ok(r.body.startsWith("CB:") && r.body.includes("wkt-theme.js"), "render(view, callback): callback に、入れたあとの HTML が渡る");
    r = await get("/d"); ok(r.body.startsWith("CB:") && r.body.includes("wkt-theme.js") && r.body.includes("データ"), "render(view, data, callback)");
    r = await get("/e"); ok(r.status === 200 && !r.body.includes("wkt-theme.js"), "対象外の画面には入れない");
    r = await get("/f"); eq([r.status, r.body], [500, "HANDLED"], "画面を作る途中でエラーになったら、今までどおりエラー処理へ渡す");
    r = await get("/g"); eq(r.body, "CB:ERR:壊れた画面", "callback にも、エラーがそのまま渡る");
  } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log("theme-inject OK " + n);
})().catch((e) => { console.log("NG:", e.stack || e); process.exit(1); });
