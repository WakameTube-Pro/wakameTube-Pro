// 本物の server.js を起動して、ログイン後に /game/games/minecraft が取得元から返ることを確かめる(ver.1.8.4)。
//   - ログインしていない人には、取得した中身が出ない(ログイン画面へ)
//   - ログインしていれば、取得元(自分のパソコン上の偽の GitHub)の中身が返る・gzip 圧縮される・ETag で 304
//   - 取得元が 404 のときは、同梱ファイル(本物の約30MBのゲーム)が返る
//   - 環境変数 MINECRAFT_SOURCE=bundled のときは、取得元に一度も接続しない
// GitHub には実際には接続しない。
// 使い方: node minecraft-live.js [実行用フォルダ。既定 ../run (node_modules あり)]
"use strict";
const path = require("path"), assert = require("assert"), http = require("http"), fs = require("fs"), zlib = require("zlib");
const root = path.resolve(process.argv[2] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); };
const MANAGED = ["LOGIN_PASSWORD", "SESSION_SECRET", "CHAT_ADMIN_PASSWORD", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN", "SITE_ID", "NETLIFY", "VERCEL", "AWS_LAMBDA_FUNCTION_NAME", "LAMBDA_TASK_ROOT", "MINECRAFT_SOURCE_URL", "MINECRAFT_SOURCE"];

async function boot(env) {
  for (const k of MANAGED) delete process.env[k];
  Object.assign(process.env, { SESSION_SECRET: "x".repeat(40) }, env);
  for (const k of Object.keys(require.cache)) if (k.startsWith(root + path.sep) && !k.includes(path.sep + "node_modules" + path.sep)) delete require.cache[k];
  const app = require(path.join(root, "server.js"));
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = "http://127.0.0.1:" + srv.address().port;
  const login = await fetch(base + "/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=wakame" });
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const get = (p, { anon, headers } = {}) => fetch(base + p, { redirect: "manual", headers: Object.assign({}, anon ? {} : { cookie }, headers || {}) });
  // 条件付きリクエスト(If-None-Match)は、Node の fetch が Cache-Control を自動で付けて 304 にならなくなるので、素の http で送る
  const rawGet = (p, headers) => new Promise((resolve, reject) => {
    http.get(base + p, { headers: Object.assign({ cookie }, headers || {}) }, (x) => { x.resume(); x.on("end", () => resolve(x)); }).on("error", reject);
  });
  const rawGetBody = (p, headers) => new Promise((resolve, reject) => {
    http.get(base + p, { headers: Object.assign({ cookie }, headers || {}) }, (x) => { const ch = []; x.on("data", (d) => ch.push(d)); x.on("end", () => resolve({ status: x.statusCode, headers: x.headers, body: Buffer.concat(ch) })); }).on("error", reject);
  });
  // 作っておいた gzip が使われるようになる(裏で作るので、少し待つ)のを待つ
  const untilPreGzipped = async (p) => {
    for (let k = 0; k < 60; k++) { const x = await rawGetBody(p, { "accept-encoding": "gzip" }); if (/-gzip"$/.test(x.headers.etag || "")) return x; await new Promise((r) => setTimeout(r, 250)); }
    return null;
  };
  return { get, rawGet, rawGetBody, untilPreGzipped, close: () => new Promise((r) => srv.close(r)) };
}

const GAME = Buffer.from("<!DOCTYPE html><html><head><title>FROM-GITHUB</title></head><body>" + "mc ".repeat(4000) + "</body></html>");
function upstream(status) {
  const st = { hits: 0, status: status || 200, etag: '"live1"' };
  const server = http.createServer((req, res) => {
    st.hits++;
    if (st.status !== 200) { res.writeHead(st.status); return res.end("nope"); }
    res.writeHead(200, { "Content-Type": "text/plain", ETag: st.etag, "Content-Length": GAME.length }); res.end(GAME);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => { st.url = "http://127.0.0.1:" + server.address().port + "/index.html"; st.close = () => new Promise((x) => { server.closeAllConnections && server.closeAllConnections(); server.close(x); }); r(st); }));
}

(async () => {
  // --- 取得できる ---
  let up = await upstream();
  let app = await boot({ MINECRAFT_SOURCE_URL: up.url });
  let r = await app.get("/game/games/minecraft", { anon: true });
  ok(r.status !== 200, "ログインしていない人には 200 を返さない(status " + r.status + ")");
  ok(!(await r.text()).includes("FROM-GITHUB"), "ログインしていない人に、取得した中身は出ない");
  ok(up.hits === 0, "ログインしていない人のリクエストでは、取得元に接続しない");
  r = await app.get("/game/games/minecraft", { headers: { "accept-encoding": "gzip" } });
  const body = await r.text();
  ok(r.status === 200 && r.headers.get("x-minecraft-source") === "github", "ログイン後: 取得元の中身が返る(X-Minecraft-Source: github)");
  ok(body.includes("FROM-GITHUB") && body.length === GAME.length, "ログイン後: 中身がそのまま返る");
  ok(r.headers.get("content-encoding") === "gzip", "ログイン後: gzip 圧縮して返る(30MBを転送しやすい)");
  ok(/^text\/html/.test(r.headers.get("content-type")), "ログイン後: text/html");
  const etag = r.headers.get("etag");
  const r304 = await app.rawGet("/game/games/minecraft", { "if-none-match": etag });
  ok(r304.statusCode === 304, "ETag が同じなら 304(ブラウザの再読み込みと同じ送り方)");
  ok(up.hits === 1, "取得元への接続は1回だけ");
  const pre = await app.untilPreGzipped("/game/games/minecraft");
  ok(pre && pre.headers["content-encoding"] === "gzip" && zlib.gunzipSync(pre.body).equals(GAME), "作っておいた gzip が使われる(ETag に -gzip・解凍すると元の中身)");
  const pre304 = await app.rawGet("/game/games/minecraft", { "accept-encoding": "gzip", "if-none-match": pre.headers.etag });
  ok(pre304.statusCode === 304, "gzip 版の ETag でも 304");
  const plain = await app.rawGetBody("/game/games/minecraft", { "accept-encoding": "identity" });
  ok(plain.status === 200 && !plain.headers["content-encoding"] && plain.body.equals(GAME), "gzip に対応していない相手には、そのままの中身");
  await app.close(); await up.close();

  // --- 取得元が 404 → 同梱ファイル ---
  up = await upstream(404);
  app = await boot({ MINECRAFT_SOURCE_URL: up.url });
  r = await app.get("/game/games/minecraft");
  const buf = Buffer.from(await r.arrayBuffer());
  const bundled = path.join(root, "views", "game", "games", "minecraft.html");
  ok(r.status === 200 && r.headers.get("x-minecraft-source") === "bundled", "取得元が 404: 同梱ファイル(X-Minecraft-Source: bundled)");
  ok(buf.length === fs.statSync(bundled).size && buf.subarray(0, 15).toString() === "<!DOCTYPE html>", "同梱ファイルが、最後まで返る");
  const preB = await app.untilPreGzipped("/game/games/minecraft");
  ok(preB && preB.headers["x-minecraft-source"] === "bundled" && zlib.gunzipSync(preB.body).length === fs.statSync(bundled).size, "同梱ファイルも、作っておいた gzip で返る(解凍すると全部のバイトが戻る)");
  await app.close(); await up.close();

  // --- bundled モード ---
  up = await upstream();
  app = await boot({ MINECRAFT_SOURCE_URL: up.url, MINECRAFT_SOURCE: "bundled" });
  r = await app.get("/game/games/minecraft"); await r.arrayBuffer();
  ok(r.headers.get("x-minecraft-source") === "bundled" && up.hits === 0, "MINECRAFT_SOURCE=bundled: 取得元に一度も接続しない");
  await app.close(); await up.close();

  console.log("minecraft-live OK: " + n + " checks");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
