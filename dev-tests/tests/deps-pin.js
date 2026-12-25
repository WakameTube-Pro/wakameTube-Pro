// 依存パッケージの固定(ver.1.8.6)の確認。
//   1) package.json … "latest"・"*" などの「勝手に新しくなる指定」が無い(ytsr・undici は版を固定)・SoundCloud ライブラリの axios を差し替える overrides がある
//   2) package-lock.json … 入っている・package.json の dependencies と同じ・axios が 1.x だけ(古い 0.x が残っていない)・
//      lock の中の URL が npm の公式レジストリだけ
//   3) 実際に入っているもの(RUN の node_modules) … SoundCloud ライブラリが、アプリ本体と同じ axios(1.x)を使う
//   4) SoundCloud の検索(アプリが使っている scdl.search)が、新しい axios でも動く(偽のサーバーで確認。SoundCloud には接続しない)
// 使い方: node deps-pin.js [ソースのパス。既定 ../src] [実行用フォルダ。既定 ../run (node_modules あり)]
"use strict";
const path = require("path"), assert = require("assert"), fs = require("fs");
const SRC = path.resolve(process.argv[2] || "../src");
const RUN = path.resolve(process.argv[3] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); }; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };
const pkg = JSON.parse(fs.readFileSync(path.join(SRC, "package.json"), "utf8"));
const major = (v) => Number(String(v).replace(/^[^\d]*/, "").split(".")[0]);

// ---- 1) package.json ----
const deps = pkg.dependencies;
const floating = Object.entries(deps).filter(([, v]) => /^(latest|\*|x|next|)$/i.test(String(v).trim()) || /^[><]/.test(String(v).trim()) || String(v).includes("||"));
eq(floating, [], "dependencies に、勝手に新しくなる指定(latest / * / > / ||)が無い");
eq(deps.ytsr, "3.8.4", "ytsr は 3.8.4 に固定");
eq(deps.undici, "8.14.1", "undici は 8.14.1 に固定");
ok(!/^[\^~]/.test(deps.ytsr) && !/^[\^~]/.test(deps.undici), "ytsr・undici は ^ や ~ なしの、ぴったりの版");
ok(Object.keys(deps).includes("soundcloud-downloader") && Object.keys(deps).includes("axios"), "soundcloud-downloader と axios は dependencies にある");
eq(pkg.overrides, { "soundcloud-downloader": { axios: "$axios" } }, "overrides: soundcloud-downloader が使う axios を、本体の axios(dependencies の指定)に合わせる");
ok(major(deps.axios) >= 1, "本体の axios は 1.x 以上: " + deps.axios);

// ---- 2) package-lock.json ----
const lockPath = path.join(SRC, "package-lock.json");
ok(fs.existsSync(lockPath), "package-lock.json が入っている");
const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
ok(lock.lockfileVersion >= 2, "lockfileVersion は 2 以上: " + lock.lockfileVersion);
eq(lock.packages[""].dependencies, pkg.dependencies, "lock の dependencies は、package.json と同じ(package.json を変えたら npm install で lock も更新する)");
eq(lock.packages[""].overrides || pkg.overrides, pkg.overrides, "lock の overrides は package.json と同じ(または省略)");
eq(lock.packages["node_modules/ytsr"].version, "3.8.4", "lock の ytsr は 3.8.4");
eq(lock.packages["node_modules/undici"].version, "8.14.1", "lock の undici は 8.14.1");
const axiosEntries = Object.entries(lock.packages).filter(([k]) => /(^|\/)node_modules\/axios$/.test(k)).map(([k, v]) => [k, v.version]);
ok(axiosEntries.length >= 1 && axiosEntries.every(([, v]) => major(v) >= 1), "lock の axios は 1.x だけ(古い 0.x が残っていない): " + JSON.stringify(axiosEntries));
eq(axiosEntries.length, 1, "axios は1つだけ(本体と SoundCloud ライブラリで共有している)");
const resolved = Object.values(lock.packages).map((v) => v.resolved).filter(Boolean);
ok(resolved.length > 50 && resolved.every((u) => u.startsWith("https://registry.npmjs.org/")), "lock の取得先は、すべて npm の公式レジストリ(https): " + resolved.length + " 件");
ok(Object.values(lock.packages).every((v) => !v.resolved || v.integrity), "lock の各パッケージに、整合性の確認(integrity)がある");
const unpinnedInLock = Object.entries(lock.packages).filter(([k, v]) => k && !v.link && !/^\d+\.\d+\.\d+/.test(v.version || ""));
eq(unpinnedInLock.map(([k]) => k), [], "lock の中に、版が決まっていないものが無い");

// ---- 3) 実際に入っているもの ----
const installed = (name) => JSON.parse(fs.readFileSync(path.join(RUN, "node_modules", name, "package.json"), "utf8")).version;
eq(installed("ytsr"), "3.8.4", "入っている ytsr は 3.8.4");
eq(installed("undici"), "8.14.1", "入っている undici は 8.14.1");
ok(major(installed("axios")) >= 1, "入っている axios は 1.x 以上: " + installed("axios"));
ok(!fs.existsSync(path.join(RUN, "node_modules", "soundcloud-downloader", "node_modules", "axios")), "soundcloud-downloader の中に、古い axios が残っていない");
const reqFrom = (from, name) => require.resolve(name, { paths: [from] });
eq(reqFrom(path.join(RUN, "node_modules", "soundcloud-downloader"), "axios"), reqFrom(RUN, "axios"), "soundcloud-downloader が読む axios は、アプリ本体と同じファイル");

// ---- 4) scdl.search が、新しい axios でも動く ----
const axios = require(path.join(RUN, "node_modules", "axios"));
const scdl = require(path.join(RUN, "node_modules", "soundcloud-downloader")).default;
(async () => {
  const seen = [];
  const savedAdapter = axios.defaults.adapter;
  axios.defaults.adapter = async (config) => {
    seen.push(String(config.url));
    return { data: { collection: [{ id: 7, title: "曲", user: { username: "ユーザー" }, artwork_url: "https://i1.sndcdn.com/a-large.jpg" }], total_results: 1 }, status: 200, statusText: "OK", headers: {}, config, request: {} };
  };
  const savedId = scdl._clientID;
  scdl._clientID = "TESTCLIENTID";
  try {
    const r = await scdl.search({ query: "テスト あ&b", resourceType: "tracks" });
    ok(r && Array.isArray(r.collection) && r.collection[0].title === "曲" && r.collection[0].user.username === "ユーザー", "scdl.search の結果が、そのまま返る(routes/music.js が使う形: collection[].title / user.username / artwork_url)");
    eq(seen.length, 1, "検索は、axios で1回だけ要求する");
    const u = new URL(seen[0]);
    ok(u.origin === "https://api-v2.soundcloud.com" && u.pathname === "/search/tracks", "要求先は SoundCloud の検索API: " + u.origin + u.pathname);
    eq(u.searchParams.get("q"), "テスト あ&b", "検索語は、正しくエンコードされて渡る(& などで壊れない)");
    eq(u.searchParams.get("client_id"), "TESTCLIENTID", "client_id が付く");
    // 失敗(通信エラー)は、例外として呼び出し側(routes/music.js の try/catch)に届く
    axios.defaults.adapter = async (config) => { const e = new Error("Request failed with status code 503"); e.isAxiosError = true; e.config = config; e.response = { status: 503, data: {}, headers: {}, config }; throw e; };
    let err = null; try { await scdl.search({ query: "x", resourceType: "tracks" }); } catch (e) { err = e; }
    ok(err && /503/.test(err.message), "SoundCloud が失敗したときは、例外になる(画面は「えらー。あらら」を出す)");
  } finally { axios.defaults.adapter = savedAdapter; scdl._clientID = savedId; }
  console.log("deps-pin OK " + n);
})().catch((e) => { console.error(e); process.exit(1); });
