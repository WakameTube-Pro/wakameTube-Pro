// Minecraft HTML Edition のルート(routes/game.js)の、単体の確認。Express を差し替えて、ハンドラーを直接呼ぶ。
//   ver.1.8.4: 取得元(GitHub)の部品を通す形に。ここでは MINECRAFT_SOURCE=bundled にして、同梱ファイルを返す動きだけを確かめる
//             (取得元からの取得は minecraft-source.js・minecraft-live.js、実ブラウザは minecraft-source-e2e.js・minecraft-smoke.js で確認)。
//   ver.1.8.6: 同梱ファイルは、1回だけ読んで・gzip して覚える(res.sendFile は使わない)。gzip ができたら、gzip 版を返す。
const assert = require("assert"), Module = require("module"), fs = require("fs"), path = require("path"), zlib = require("zlib");
const routes = [];
const router = { get: (p, ...h) => routes.push({ p, h }), use() {} };
const orig = Module._load;
Module._load = function (req, ...a) { if (req === "express") return { Router: () => router }; return orig.call(this, req, ...a); };
require("../src/routes/game.js");
Module._load = orig;
const mcs = require("../src/server/minecraft-source.js");
const i = routes.findIndex((r) => r.p === "/games/minecraft"), j = routes.findIndex((r) => r.p === "/games/:id");
assert.ok(i >= 0 && j >= 0 && i < j); console.log("ok /games/minecraft is registered before /games/:id");
process.env.MINECRAFT_SOURCE = "bundled";

const mkRes = () => ({ headers: {}, statusCode: 200, body: null, ctype: null, set(k, v) { this.headers[k] = v; return this; }, type(t) { this.ctype = t; return this; }, status(c) { this.statusCode = c; return this; }, send(b) { this.body = b; return this; } });
const mkReq = (accepts) => ({ acceptsEncodings: (e) => (accepts.includes(e) ? e : false) });
const FILE = path.join(__dirname, "../src/views/game/games/minecraft.html");

(async () => {
  const file = fs.readFileSync(FILE);
  // --- 同梱ファイルを返す(gzip なしのクライアント) ---
  let res = mkRes(), nextErr = null;
  await routes[i].h[0](mkReq([]), res, (e) => { nextErr = e; });
  assert.equal(res.headers["Cache-Control"], "private, no-cache"); console.log("ok Cache-Control private, no-cache (revalidate by ETag)");
  assert.equal(res.headers["X-Minecraft-Source"], "bundled"); console.log("ok X-Minecraft-Source: bundled (MINECRAFT_SOURCE=bundled)");
  assert.equal(res.headers["Vary"], "Accept-Encoding"); console.log("ok Vary: Accept-Encoding");
  assert.ok(Buffer.isBuffer(res.body) && res.body.equals(file), "bundled body is the whole file"); console.log("ok sends the whole bundled file (", file.length, "bytes) as a buffer");
  assert.ok(/^"mcb-[0-9a-f]{24}"$/.test(res.headers["ETag"]) && !res.headers["Content-Encoding"]); console.log("ok ETag is set; no Content-Encoding for a client without gzip");
  assert.ok(/html/.test(res.ctype)); assert.equal(nextErr, null);

  // --- gzip ができたら、gzip 版を返す ---
  const entry = await mcs.bundled.get();
  const gz = await entry.gzipPromise;
  assert.ok(Buffer.isBuffer(gz) && gz.length < file.length / 1.2, "gzip is much smaller");
  res = mkRes(); await routes[i].h[0](mkReq(["gzip", "deflate"]), res, () => {});
  assert.equal(res.headers["Content-Encoding"], "gzip"); assert.ok(res.headers["ETag"].endsWith('-gzip"') && res.headers["ETag"].startsWith('"mcb-'));
  assert.ok(zlib.gunzipSync(res.body).equals(file)); console.log("ok client with gzip gets the pre-made gzip (ETag has -gzip), which decompresses to the whole file");
  const res2 = mkRes(); await routes[i].h[0](mkReq(["gzip"]), res2, () => {});
  assert.ok(res2.body === res.body, "the same gzip buffer is reused (not compressed again)"); console.log("ok the same gzip buffer is reused for every request");
  res = mkRes(); await routes[i].h[0](mkReq([]), res, () => {});
  assert.ok(!res.headers["Content-Encoding"] && res.body.equals(file) && !res.headers["ETag"].includes("gzip")); console.log("ok client without gzip still gets the plain file (different ETag)");
  assert.equal(entry, await mcs.bundled.get()); console.log("ok the bundled file is read once and remembered");

  // --- ファイルが無い / 読めない ---
  const realGet = mcs.bundled.get;
  mcs.bundled.get = async () => { throw Object.assign(new Error("gone"), { code: "ENOENT" }); };
  res = mkRes(); nextErr = null; await routes[i].h[0](mkReq([]), res, (e) => { nextErr = e; });
  assert.equal(res.statusCode, 503); assert.ok(/index\.html/.test(String(res.body)) && nextErr === null); console.log("ok no bundled file (ENOENT) → 503 with an explanation");
  mcs.bundled.get = async () => { throw new Error("disk error"); };
  res = mkRes(); nextErr = null; await routes[i].h[0](mkReq([]), res, (e) => { nextErr = e; });
  assert.ok(nextErr instanceof Error && res.body === null); console.log("ok other read error → next(err)");
  mcs.bundled.get = realGet;

  // --- ファイルの中身: HTML として始まり終わっている (途中で切れていない) ---
  assert.ok(file.slice(0, 15).toString().toLowerCase().startsWith("<!doctype html>")); assert.ok(file.slice(-20).toString().trim().endsWith("</html>"));
  assert.ok(file.indexOf("<%") < 0, "no EJS tags"); console.log("ok bundled file is a complete HTML document, size", file.length);
  // --- ゲーム一覧の iframe の行き先 ---
  const home = fs.readFileSync(path.join(__dirname, "../src/views/game/games/home.ejs"), "utf8");
  assert.ok(/'mc': '\/game\/games\/minecraft'/.test(home) && !/benkyo-gakusyu/.test(home)); console.log("ok games hub maps id=mc to /game/games/minecraft");
  console.log("minecraft OK");
})().catch((e) => { console.error(e); process.exit(1); });
