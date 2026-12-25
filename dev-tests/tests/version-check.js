// ホーム下部の「更新確認用」(ver.1.8.5)の確認。
//   - 比較先は、Pro 自身のリポジトリ(main)の version.json(Plus のリポジトリではない)。取得は no-store・3秒で時間切れ
//   - ローカルの version.json と同じ → 最新版 / 違う → 更新あり / 取得できない(404・通信失敗・unknown)→ 更新ありにはしない(画面は出る)
//   - version.json は YYYY.MM.DD の形で、README の更新履歴の最新の日付と同じ(Pro を更新するたびに上げる運用を守れているか)
// GitHub には実際には接続しない(fetch を差し替える)。
// 使い方: node version-check.js [ソースのパス。既定 ../src] [実行用フォルダ。既定 ../run (node_modules あり)]
"use strict";
const path = require("path"), assert = require("assert"), fs = require("fs"), http = require("http");
const SRC = path.resolve(process.argv[2] || "../src");
const RUN = path.resolve(process.argv[3] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); }; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };
const express = require(path.join(RUN, "node_modules", "express"));
const PRO_URL = "https://raw.githubusercontent.com/WakameTube-Pro/wakameTube-Pro/refs/heads/main/version.json";
const local = JSON.parse(fs.readFileSync(path.join(SRC, "version.json"), "utf8")).version;

// ---- 1) version.json と README の更新履歴 ----
ok(/^\d{4}\.\d{2}\.\d{2}$/.test(local), "version.json は YYYY.MM.DD の形: " + local);
const readme = fs.readFileSync(path.join(SRC, "README.md"), "utf8");
const dates = [...readme.matchAll(/^- (\d{4})\/(\d{2})\/(\d{2}) - \*\*ver\./gm)].map((m) => m[1] + "." + m[2] + "." + m[3]).sort();
ok(dates.length > 5, "README の更新履歴(ver.つき)の日付を取り出せる");
eq(local, dates[dates.length - 1], "version.json の日付は、README の更新履歴の最新の日付と同じ(Pro を更新したら version.json も上げる)");
const routeSrc = fs.readFileSync(path.join(SRC, "routes/wakametube.js"), "utf8");
ok(routeSrc.includes('"' + PRO_URL + '"'), "比較先は Pro のリポジトリ(main)の version.json");
ok(!/toka-kun\/wkt-Plus\/refs\/heads\/master\/version\.json/.test(routeSrc.replace(/^\s*\/\/.*$/gm, "")), "コードの中(コメント以外)に、Plus の version.json の URL が残っていない");

// ---- 2) 本物のルート(/)で、fetch を差し替えて確認 ----
const realFetch = global.fetch;
function boot() {
  for (const k of Object.keys(require.cache)) if (k === path.join(RUN, "routes", "wakametube.js")) delete require.cache[k];   // 結果の記憶(キャッシュ)を捨てる
  const router = require(path.join(RUN, "routes/wakametube.js"));
  const app = express();
  app.set("views", path.join(RUN, "views"));
  app.engine("ejs", (file, opts, cb) => cb(null, JSON.stringify({ version: opts.version, appVersion: opts.appVersion, isOutdated: opts.isOutdated })));   // 画面の代わりに、渡された値を返す
  app.set("view engine", "ejs");
  app.use("/wkt", router);
  return new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
}
const get = (server) => new Promise((resolve, reject) => {
  http.get({ host: "127.0.0.1", port: server.address().port, path: "/wkt/" }, (r) => { let b = ""; r.on("data", (d) => b += d); r.on("end", () => resolve({ status: r.statusCode, body: b })); }).on("error", reject);
});
async function scenario(stub) {
  const calls = [];
  global.fetch = async (url, init) => { calls.push({ url: String(url), init }); return stub(url, init); };
  const server = await boot();
  const origErr = console.error; console.error = () => {};
  try { const r = await get(server); return { r, calls, json: (() => { try { return JSON.parse(r.body); } catch (e) { return null; } })() }; }
  finally { console.error = origErr; server.close(); }
}
const ok200 = (version) => ({ ok: true, status: 200, json: async () => ({ version }) });

(async () => {
  try {
    let s = await scenario(() => ok200(local));
    eq(s.r.status, 200, "同じ日付: 画面が出る");
    eq(s.json.isOutdated, false, "ローカルとリモートが同じ日付 → 最新版(isOutdated: false)");
    eq(s.json.version, local, "画面に渡す version は、ローカルの version.json の日付");
    ok(/^\d+\.\d+\.\d+$/.test(s.json.appVersion), "画面に渡す appVersion は ver.a.b.c の形(package.json の version)");
    eq(s.calls.length, 1, "リモートの確認は1回");
    eq(s.calls[0].url, PRO_URL, "確認に行く先は、Pro のリポジトリ(main)の version.json");
    ok(!s.calls.some((c) => /toka-kun|wkt-Plus/.test(c.url)), "Plus のリポジトリには取りに行かない");
    eq(s.calls[0].init.cache, "no-store", "取得は no-store(古い結果を使わない)");
    ok(s.calls[0].init.signal && typeof s.calls[0].init.signal.aborted === "boolean", "取得には時間切れ(signal)がある");

    s = await scenario(() => ok200("2099.01.01"));
    eq(s.json.isOutdated, true, "リモートの日付が違う(Pro の最新版が出ている) → 更新あり(isOutdated: true)");
    s = await scenario(() => ok200("2000.01.01"));
    eq(s.json.isOutdated, true, "リモートの日付が古くても、違えば更新あり(比べているのは「同じかどうか」)");

    s = await scenario(() => ({ ok: false, status: 404, json: async () => ({}) }));
    ok(s.r.status === 200 && s.json.isOutdated === false, "リモートが 404: 画面は出て、更新ありにはしない");
    s = await scenario(() => { throw new Error("network down"); });
    ok(s.r.status === 200 && s.json.isOutdated === false, "通信失敗: 画面は出て、更新ありにはしない");
    s = await scenario(() => ok200(undefined));
    ok(s.r.status === 200 && s.json.isOutdated === false, "リモートの中身に version が無い(unknown): 更新ありにはしない");
    s = await scenario(() => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("bad json"); } }));
    ok(s.r.status === 200 && s.json.isOutdated === false, "リモートが JSON ではない: 画面は出て、更新ありにはしない");

    console.log("version-check OK " + n);
  } finally { global.fetch = realFetch; }
})().catch((e) => { console.error(e); process.exit(1); });
