// ゲーム「Minecraft HTML Edition」の取得元(ver.1.8.4)の確認。
//   1) 取得元URLの検査(raw.githubusercontent.com / cdn.jsdelivr.net/gh だけ。localhost の http は確認用)
//   2) server/minecraft-source.js … 偽の GitHub(自分のパソコン上のHTTPサーバー)を相手に、
//      取得・10分の記憶・ETag での確認(304)・更新の反映・404や500や通信失敗のときの切り替え(同梱ファイル / 前に取れた版)・
//      HTMLではないもの/小さすぎ/大きすぎ/時間切れの拒否・初回が遅いときの切り替え・同時リクエストの1回化・ログの間引き
//   3) routes/game.js の本物の /game/games/minecraft を実際にHTTPで呼んで確認(X-Minecraft-Source・ETag→304・同梱ファイルへの切り替え)
//   4) 同梱ファイル(切り替え先)が、いまも入っていること
// GitHub には実際には接続しない(最後の「既定のURL」の確認も、URLの文字だけを見る)。
// 使い方: node minecraft-source.js [ソースのパス。既定 ../src] [実行用フォルダ。既定 ../run (node_modules あり)]
"use strict";
const path = require("path"), assert = require("assert"), fs = require("fs"), http = require("http"), zlib = require("zlib"), os = require("os");
const SRC = path.resolve(process.argv[2] || "../src");
const RUN = path.resolve(process.argv[3] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); }; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };
const mod = require(path.join(SRC, "server/minecraft-source.js"));
const { parseSourceUrl, looksLikeHtml, createMinecraftSource, createBundledSource, gzipEtag, forEnv, DEFAULT_URL, BUNDLED_FILE } = mod;
const modRun = require(path.join(RUN, "server/minecraft-source.js")); // ルート(RUN 側の routes/game.js)が使っているものと同じ。ルートの確認では、こちらの記憶・gzip を待つ
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- 1) 取得元URLの検査 ----
eq(DEFAULT_URL, "https://raw.githubusercontent.com/WakameTube-Pro/MINECRAFT-HTML_Edition/main/index.html", "既定の取得元は WakameTube-Pro/MINECRAFT-HTML_Edition の main の index.html");
for (const good of [
  "https://raw.githubusercontent.com/WakameTube-Pro/MINECRAFT-HTML_Edition/main/index.html",
  "  https://raw.githubusercontent.com/WakameTube-Pro/MINECRAFT-HTML_Edition/main/minecraft.html  ",
  "https://raw.githubusercontent.com/WakameTube-Pro/MINECRAFT-HTML_Edition/refs/heads/dev/index.html",
  "https://cdn.jsdelivr.net/gh/WakameTube-Pro/MINECRAFT-HTML_Edition@main/index.html",
  "http://localhost:3000/mc.html", "http://127.0.0.1:8080/index.html",
]) ok(parseSourceUrl(good) !== null, "通す: " + good.trim());
eq(parseSourceUrl("https://raw.githubusercontent.com/a/b/main/index.html#frag"), "https://raw.githubusercontent.com/a/b/main/index.html", "# 以降は捨てる");
for (const bad of [
  "http://raw.githubusercontent.com/a/b/main/index.html",       // 公開先の http
  "https://example.com/index.html", "https://github.com/WakameTube-Pro/MINECRAFT-HTML_Edition/blob/main/index.html",
  "https://raw.githubusercontent.com.evil.example/a/b/main/index.html", "https://evil.example/raw.githubusercontent.com/a/b",
  "https://raw.githubusercontent.com/", "https://raw.githubusercontent.com",
  "https://cdn.jsdelivr.net/npm/foo/index.html", "https://cdn.jsdelivr.net/gh/",
  "https://user:pass@raw.githubusercontent.com/a/b/main/index.html",
  "http://localhost", "http://192.168.0.1/index.html",
  "javascript:alert(1)", "file:///etc/passwd", "data:text/html,x",
  "", "   ", undefined, null, 123, {}, ["https://raw.githubusercontent.com/a/b/c.html"],
  "https://raw.githubusercontent.com/" + "a".repeat(600),
]) eq(parseSourceUrl(bad), null, "拒否: " + String(bad).slice(0, 50));

ok(looksLikeHtml(Buffer.from("<!DOCTYPE html><html></html>")), "HTML: DOCTYPE");
ok(looksLikeHtml(Buffer.from("\n  <!doctype HTML>\n<html>")), "HTML: 前に空白・小文字");
ok(looksLikeHtml(Buffer.from("\uFEFF<html lang=ja>")), "HTML: BOM つき <html");
for (const bad of ["404: Not Found", '{"message":"Not Found"}', "", "<?xml version=\"1.0\"?><svg/>", "<div>断片</div>", "console.log(1)"]) ok(!looksLikeHtml(Buffer.from(bad)), "HTML ではない: " + bad.slice(0, 20));
ok(!looksLikeHtml(null) && !looksLikeHtml(Buffer.alloc(0)), "null/空は HTML ではない");

// ---- 偽の GitHub ----
const pad = (head, size) => Buffer.from(head + "<!-- " + "x".repeat(Math.max(0, size - head.length - 10)) + " --></html>");
const GAME_A = pad("<!DOCTYPE html><html><head><title>MC A</title></head><body>", 3000);
const GAME_B = pad("<!DOCTYPE html><html><head><title>MC B</title></head><body>", 4000);
function startUpstream(init) {
  const st = Object.assign({ status: 200, body: GAME_A, etag: '"v1"', delayMs: 0, chunked: false, hits: 0, last: null, ctype: "text/plain; charset=utf-8" }, init || {});
  const server = http.createServer((req, res) => {
    st.hits++; st.last = req.headers;
    const respond = () => {
      if (st.status === 200 && st.etag && req.headers["if-none-match"] === st.etag) { res.writeHead(304, { ETag: st.etag }); return res.end(); }
      const h = { "Content-Type": st.ctype }; if (st.etag && st.status === 200) h.ETag = st.etag;
      if (!st.chunked && st.status === 200) h["Content-Length"] = st.body.length;
      res.writeHead(st.status, h);
      if (st.status !== 200) return res.end(String(st.status) + ": error");
      if (st.chunked) { const mid = Math.floor(st.body.length / 2); res.write(st.body.subarray(0, mid)); setTimeout(() => res.end(st.body.subarray(mid)), 5); } else res.end(st.body);
    };
    st.delayMs ? setTimeout(respond, st.delayMs) : respond();
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => { st.url = "http://127.0.0.1:" + server.address().port + "/index.html"; st.close = () => new Promise((r) => { server.closeAllConnections && server.closeAllConnections(); server.close(r); }); resolve(st); }));
}
const mk = (url, extra) => { const logs = []; let clock = 1_000_000; const src = createMinecraftSource(Object.assign({ url, ttlMs: 1000, failTtlMs: 500, timeoutMs: 2000, waitMs: 1500, now: () => clock, logger: (m) => logs.push(m) }, extra || {})); return { src, logs, tick: (ms) => { clock += ms; } }; };

(async () => {
  // ---- 2) 取得と記憶・確認・更新 ----
  let up = await startUpstream();
  let t = mk(up.url);
  let r = await t.src.get();
  eq(r.source, "github", "取得できたら github");
  ok(Buffer.isBuffer(r.body) && r.body.equals(GAME_A), "中身は取得したもの");
  ok(/^"mc-[0-9a-f]{24}"$/.test(r.etag), "ETag は自前の形式(\"mc-…\")");
  eq(up.hits, 1, "取得は1回");
  const gz1 = await r.gzipPromise;
  ok(Buffer.isBuffer(gz1) && zlib.gunzipSync(gz1).equals(GAME_A), "取得した版の gzip を、裏で作る(解凍すると、元の中身に戻る)");
  ok((await t.src.get()).gzip === gz1, "gzip は、できたあとは、同じものを使い回す(毎回作らない)");
  eq(gzipEtag(r.etag), r.etag.slice(0, -1) + '-gzip"', "gzip 版の ETag は、通常版の ETag に -gzip を付けた別のもの");
  eq(gzipEtag("W/abc"), "W/abc", "引用符で終わらない ETag は、そのまま(壊さない)");
  ok(up.last["user-agent"] === "wakameTube-Pro" && !up.last["if-none-match"], "初回は If-None-Match なし・User-Agent あり");
  await t.src.get(); t.tick(900); await t.src.get();
  eq(up.hits, 1, "記憶している間(ttl 内)は取りに行かない");
  t.tick(200);
  r = await t.src.get();
  eq(up.hits, 2, "ttl が過ぎたら確認に行く");
  eq(up.last["if-none-match"], '"v1"', "確認は If-None-Match で行う");
  ok(r.source === "github" && r.body.equals(GAME_A), "304 のときは、記憶している版をそのまま使う");
  await t.src.get();
  eq(up.hits, 2, "304 のあとは、また ttl の間は取りに行かない(確認できた時点から数え直す)");
  t.tick(1100); up.body = GAME_B; up.etag = '"v2"';
  r = await t.src.get();
  ok(r.source === "github" && r.body.equals(GAME_B), "リポジトリが更新されたら、次の確認で新しい版になる");
  const gz2 = await r.gzipPromise;
  ok(gz2 !== gz1 && zlib.gunzipSync(gz2).equals(GAME_B), "更新された版には、新しい gzip が作られる(古い gzip を使い回さない)");
  eq(up.hits, 3, "更新の取得は1回");
  const etagB = r.etag;
  t.tick(1100); up.status = 500;
  r = await t.src.get();
  ok(r.source === "github" && r.body.equals(GAME_B) && r.etag === etagB, "500 になっても、前に取れた版をそのまま返す");
  const h500 = up.hits;
  await t.src.get(); t.tick(100); await t.src.get();
  eq(up.hits, h500, "失敗したあと(failTtl 内)は取りに行かない");
  ok(t.logs.length === 1 && t.logs[0].includes("HTTP 500") && t.logs[0].includes("前に取得した版"), "失敗は1回だけログに出る(前の版を使うと書く)");
  up.status = 200; t.tick(600);
  r = await t.src.get();
  ok(r.source === "github" && up.hits === h500 + 1, "failTtl が過ぎたら、また取りに行く(直っていれば元に戻る)");
  await up.close();

  // ---- 取れないとき: 404(リポジトリにまだ無い) ----
  up = await startUpstream({ status: 404 });
  t = mk(up.url);
  r = await t.src.get();
  eq(r, { source: "bundled" }, "404 は同梱ファイルに切り替える");
  ok(t.logs.length === 1 && t.logs[0].includes("HTTP 404") && t.logs[0].includes("index.html がまだ無い") && t.logs[0].includes("同梱ファイル"), "404 のログは、index.html がまだ無いことと同梱ファイルを使うことを書く");
  await t.src.get();
  eq(up.hits, 1, "404 のあと(failTtl 内)は取りに行かない");
  t.tick(600); up.status = 200; up.body = GAME_A;
  r = await t.src.get();
  ok(r.source === "github" && r.body.equals(GAME_A), "リポジトリに index.html が置かれたら、failTtl のあと自動で github に切り替わる");
  await up.close();

  // ---- 取れないとき: HTMLではない・小さい・大きい・時間切れ・通信失敗 ----
  const bad = [
    ["JSON", { body: Buffer.from(JSON.stringify({ message: "x".repeat(2000) })) }, "HTML ではありません"],
    ["404の文字", { body: Buffer.from("404: Not Found".padEnd(2000, " ")) }, "HTML ではありません"],
    ["小さすぎるHTML", { body: Buffer.from("<!DOCTYPE html><html></html>") }, "小さすぎ"],
    ["空", { body: Buffer.alloc(0) }, "小さすぎ"],
  ];
  for (const [name, init, why] of bad) {
    up = await startUpstream(init); t = mk(up.url);
    r = await t.src.get();
    ok(r.source === "bundled" && t.logs[0].includes(why), name + ": 拒否して同梱ファイルに切り替える(" + why + ")");
    await up.close();
  }
  const BIG = pad("<!DOCTYPE html><html>", 5000);
  up = await startUpstream({ body: BIG }); t = mk(up.url, { maxBytes: 4000 });
  r = await t.src.get();
  ok(r.source === "bundled" && t.logs[0].includes("大きすぎ") && t.logs[0].includes("(" + BIG.length + " バイト)"), "大きすぎる(Content-Length で分かる): 本文を読む前に、サイズを示して拒否する");
  await up.close();
  up = await startUpstream({ body: pad("<!DOCTYPE html><html>", 5000), chunked: true }); t = mk(up.url, { maxBytes: 4000 });
  r = await t.src.get();
  ok(r.source === "bundled" && t.logs[0].includes("大きすぎ"), "大きすぎる(Content-Length が無くても、読みながら数えて拒否する)");
  await up.close();
  up = await startUpstream({ delayMs: 600 }); t = mk(up.url, { timeoutMs: 150, waitMs: 3000 });
  let t0 = Date.now(); r = await t.src.get();
  ok(r.source === "bundled" && Date.now() - t0 < 1500 && t.logs[0].includes("時間切れ"), "時間切れ(timeoutMs): ぶら下がらず、同梱ファイルに切り替える");
  await up.close();
  await sleep(50);
  t = mk("http://127.0.0.1:9/index.html");     // 誰も聞いていないポート
  r = await t.src.get();
  ok(r.source === "bundled" && t.logs[0].includes("通信に失敗"), "通信失敗: 同梱ファイルに切り替える");
  const l0 = t.logs.length; t.tick(600); await t.src.get(); t.tick(600); await t.src.get();
  eq(t.logs.length, l0, "同じ失敗理由は、間隔(logIntervalMs)内なら何度でも1回しかログに出ない");
  t.tick(11 * 60 * 1000); await t.src.get();
  eq(t.logs.length, l0 + 1, "間隔が過ぎたら、また1回出る");

  // ---- 初回が遅いとき・同時リクエスト・bundled モード ----
  up = await startUpstream({ delayMs: 400 });
  t = mk(up.url, { waitMs: 80, timeoutMs: 3000 });
  t0 = Date.now(); r = await t.src.get();
  ok(r.source === "bundled" && Date.now() - t0 < 350, "初回の取得が waitMs より遅いときは、そのリクエストだけ同梱ファイルを返す(待たせない)");
  await sleep(600);
  r = await t.src.get();
  ok(r.source === "github" && r.body.equals(GAME_A), "裏で取得は続いていて、次のリクエストからは github の版");
  eq(up.hits, 1, "裏の取得もやり直さない(1回だけ)");
  await up.close();
  up = await startUpstream({ delayMs: 100 }); t = mk(up.url);
  const many = await Promise.all([1, 2, 3, 4, 5, 6].map(() => t.src.get()));
  ok(many.every((x) => x.source === "github" && x.body.equals(GAME_A)) && up.hits === 1, "同時に6つ来ても、GitHub への取得は1回だけ");
  await up.close();
  up = await startUpstream(); t = mk(up.url, { mode: "bundled" });
  eq(await t.src.get(), { source: "bundled" }, "mode: bundled は、取得せず同梱ファイル");
  eq(up.hits, 0, "mode: bundled は GitHub に一度も接続しない");
  await up.close();

  // ---- 同梱ファイルの読み込み(1回だけ読む・gzip・変わったら読み直す・無ければ ENOENT) ----
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mcb-"));
  const tf = path.join(tmp, "minecraft.html");
  fs.writeFileSync(tf, GAME_A);
  const bs = createBundledSource(tf);
  const [b1, b1b] = await Promise.all([bs.get(), bs.get()]);
  ok(b1 === b1b && b1.source === "bundled" && b1.body.equals(GAME_A), "同梱: 同時に2回呼んでも、読み込みは1回(同じ結果)");
  ok(/^"mcb-[0-9a-f]{24}"$/.test(b1.etag), "同梱: ETag は \"mcb-…\" の形");
  ok(zlib.gunzipSync(await b1.gzipPromise).equals(GAME_A), "同梱: gzip を作る(解凍すると元に戻る)");
  ok((await bs.get()) === b1, "同梱: ファイルが変わっていなければ、読み直さない(同じものを返す)");
  fs.writeFileSync(tf, GAME_B); const later = new Date(Date.now() + 5000); fs.utimesSync(tf, later, later);
  const b2 = await bs.get();
  ok(b2 !== b1 && b2.body.equals(GAME_B) && b2.etag !== b1.etag, "同梱: ファイルが変わったら(更新日時・サイズ)、読み直して ETag も変わる");
  ok(zlib.gunzipSync(await b2.gzipPromise).equals(GAME_B), "同梱: 新しい gzip も作られる");
  fs.unlinkSync(tf);
  let enoent = null; try { await bs.get(); } catch (e) { enoent = e; }
  ok(enoent && enoent.code === "ENOENT", "同梱: ファイルが無いときは、ENOENT で失敗する(呼び出し側が 503 にする)");
  fs.rmdirSync(tmp);

  // ---- forEnv(環境変数) ----
  const env = (o) => Object.assign({}, o);
  const a = forEnv(env({}));
  eq(a.url, DEFAULT_URL, "環境変数なし: 既定の取得元");
  eq(a.mode, "auto", "環境変数なし: auto");
  ok(forEnv(env({})) === a, "同じ設定なら、同じものを使い回す(記憶した版が消えない)");
  eq(forEnv(env({ MINECRAFT_SOURCE_URL: "https://example.com/x.html" })).url, DEFAULT_URL, "正しくない MINECRAFT_SOURCE_URL は無視して既定を使う(任意のサイトからは取得しない)");
  eq(forEnv(env({ MINECRAFT_SOURCE_URL: "javascript:alert(1)" })).url, DEFAULT_URL, "javascript: も無視");
  const custom = "https://raw.githubusercontent.com/WakameTube-Pro/MINECRAFT-HTML_Edition/dev/mc.html";
  const c = forEnv(env({ MINECRAFT_SOURCE_URL: custom }));
  ok(c.url === custom && c !== a, "正しい MINECRAFT_SOURCE_URL は取得元になり、設定が変わると作り直す");
  eq(forEnv(env({ MINECRAFT_SOURCE: "bundled" })).mode, "bundled", "MINECRAFT_SOURCE=bundled");
  eq(forEnv(env({ MINECRAFT_SOURCE: " BUNDLED " })).mode, "bundled", "MINECRAFT_SOURCE=BUNDLED(大文字・空白)も bundled");
  eq(forEnv(env({ MINECRAFT_SOURCE: "github" })).mode, "auto", "それ以外の値は auto");

  // ---- 3) 本物のルート ----
  const express = require(path.join(RUN, "node_modules", "express"));
  const game = require(path.join(RUN, "routes/game.js"));
  const app = express();
  app.set("view engine", "ejs"); app.set("views", path.join(RUN, "views"));
  app.use("/game", game);
  const server = await new Promise((res) => { const s = app.listen(0, "127.0.0.1", () => res(s)); });
  const port = server.address().port;
  const get = (p, headers) => new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: p, headers: headers || {} }, (rs) => { const ch = []; rs.on("data", (d) => ch.push(d)); rs.on("end", () => resolve({ status: rs.statusCode, headers: rs.headers, body: Buffer.concat(ch) })); }).on("error", reject);
  });
  const saved = { u: process.env.MINECRAFT_SOURCE_URL, s: process.env.MINECRAFT_SOURCE };
  const bundledSize = fs.statSync(BUNDLED_FILE).size;
  try {
    delete process.env.MINECRAFT_SOURCE;
    up = await startUpstream();
    process.env.MINECRAFT_SOURCE_URL = up.url;
    let rs = await get("/game/games/minecraft");
    ok(rs.status === 200 && rs.headers["x-minecraft-source"] === "github" && rs.body.equals(GAME_A), "ルート: 取得できたら、その中身を返す(X-Minecraft-Source: github)");
    ok(/^text\/html/.test(rs.headers["content-type"]), "ルート: Content-Type は text/html");
    eq(rs.headers["cache-control"], "private, no-cache", "ルート: Cache-Control は private, no-cache");
    ok(/^"mc-/.test(rs.headers.etag || ""), "ルート: ETag が付く");
    const etag = rs.headers.etag;
    const rs304 = await get("/game/games/minecraft", { "If-None-Match": etag });
    ok(rs304.status === 304 && rs304.body.length === 0, "ルート: ETag が同じなら 304(本文なし)");
    eq(up.hits, 1, "ルート: 2回目のリクエストでは GitHub に取りに行かない");
    const rsHead = await new Promise((resolve, reject) => { const q = http.request({ host: "127.0.0.1", port, path: "/game/games/minecraft", method: "HEAD" }, (x) => { x.resume(); x.on("end", () => resolve(x)); }); q.on("error", reject); q.end(); });
    ok(rsHead.statusCode === 200 && rsHead.headers["x-minecraft-source"] === "github", "ルート: HEAD も動く");
    // gzip 版(圧縮の使い回し): 作れたあとは、gzip に対応しているクライアントには、作っておいた gzip を返す
    await (await modRun.forEnv(process.env).get()).gzipPromise;
    const rawGet = (p, headers) => new Promise((resolve, reject) => { http.get({ host: "127.0.0.1", port, path: p, headers: headers || {} }, (x) => { const ch = []; x.on("data", (d) => ch.push(d)); x.on("end", () => resolve({ status: x.statusCode, headers: x.headers, body: Buffer.concat(ch) })); }).on("error", reject); });
    const rz = await rawGet("/game/games/minecraft", { "Accept-Encoding": "gzip" });
    ok(rz.status === 200 && rz.headers["content-encoding"] === "gzip" && zlib.gunzipSync(rz.body).equals(GAME_A), "ルート: gzip 対応なら、作っておいた gzip を返す(解凍すると元の中身)");
    ok(/^"mc-[0-9a-f]{24}-gzip"$/.test(rz.headers.etag) && rz.headers.vary === "Accept-Encoding", "ルート: gzip 版の ETag は -gzip 付き・Vary: Accept-Encoding");
    const rz304 = await rawGet("/game/games/minecraft", { "Accept-Encoding": "gzip", "If-None-Match": rz.headers.etag });
    ok(rz304.status === 304, "ルート: gzip 版の ETag でも 304");
    const rp = await rawGet("/game/games/minecraft", { "Accept-Encoding": "identity" });
    ok(rp.status === 200 && !rp.headers["content-encoding"] && rp.body.equals(GAME_A) && rp.headers.etag === etag, "ルート: gzip に対応していないクライアントには、そのままの中身(ETag は通常版)");
    await up.close();

    // 取れない(404)→ 同梱ファイル
    up = await startUpstream({ status: 404 });
    process.env.MINECRAFT_SOURCE_URL = up.url;
    rs = await get("/game/games/minecraft");
    ok(rs.status === 200 && rs.headers["x-minecraft-source"] === "bundled", "ルート: 取れない(404)ときは同梱ファイル(X-Minecraft-Source: bundled)");
    eq(rs.body.length, bundledSize, "ルート: 同梱ファイルは、全部そのまま返る(サイズが一致)");
    ok(rs.body.subarray(0, 15).toString() === "<!DOCTYPE html>", "ルート: 同梱ファイルの先頭は <!DOCTYPE html>");
    eq(rs.headers["cache-control"], "private, no-cache", "ルート(同梱): Cache-Control は private, no-cache");
    ok(/^"mcb-/.test(rs.headers.etag || "") && rs.headers.vary === "Accept-Encoding", "ルート(同梱): ETag は \"mcb-…\"・Vary: Accept-Encoding");
    await (await modRun.bundled.get()).gzipPromise;
    const rbz = await rawGet("/game/games/minecraft", { "Accept-Encoding": "gzip" });
    ok(rbz.headers["content-encoding"] === "gzip" && rbz.body.length < bundledSize / 1.2 && /-gzip"$/.test(rbz.headers.etag), "ルート(同梱): 作っておいた gzip を返す(約30MB → 約20MB)");
    ok(zlib.gunzipSync(rbz.body).length === bundledSize, "ルート(同梱): gzip を解凍すると、全部のバイトが戻る");
    await up.close();

    // bundled モード
    up = await startUpstream();
    process.env.MINECRAFT_SOURCE_URL = up.url; process.env.MINECRAFT_SOURCE = "bundled";
    rs = await get("/game/games/minecraft");
    ok(rs.headers["x-minecraft-source"] === "bundled" && up.hits === 0, "ルート: MINECRAFT_SOURCE=bundled は、取得せず同梱ファイル");
    await up.close();

    // ほかのゲームのページは今までどおり
    const other = await get("/game/games/minecraft/../nonexistent");
    ok(other.status !== 200 || !other.body.equals(GAME_A), "ルート: ほかのパスにMinecraftの中身は出ない");
  } finally {
    if (saved.u === undefined) delete process.env.MINECRAFT_SOURCE_URL; else process.env.MINECRAFT_SOURCE_URL = saved.u;
    if (saved.s === undefined) delete process.env.MINECRAFT_SOURCE; else process.env.MINECRAFT_SOURCE = saved.s;
    server.close();
  }

  // ---- 4) 同梱ファイル・ルートの作り ----
  ok(fs.existsSync(BUNDLED_FILE) && bundledSize > 1_000_000, "切り替え先の同梱ファイル(views/game/games/minecraft.html)が入っている");
  const routeSrc = fs.readFileSync(path.join(SRC, "routes/game.js"), "utf8");
  ok(routeSrc.includes('minecraftSource.forEnv(process.env).get()') && routeSrc.includes('"X-Minecraft-Source"'), "routes/game.js は取得元の部品を通している");
  ok(routeSrc.includes("minecraftSource.bundled.get()") && !/res\.sendFile\(minecraftSource/.test(routeSrc), "routes/game.js は、同梱ファイルを、覚えた中身(gzip つき)から返している(毎回読み直さない)");
  ok(fs.readFileSync(path.join(SRC, "views/game/games/home.ejs"), "utf8").includes("'mc': '/game/games/minecraft'"), "ゲーム一覧の mc は、いままでと同じ /game/games/minecraft");

  console.log("minecraft-source OK " + n);
})().catch((e) => { console.error(e); process.exit(1); });
