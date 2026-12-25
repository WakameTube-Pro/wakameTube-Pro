// 「通常」再生の設定(サーバーの優先順位・画質)の、決まりごとの確認。
// server/playback-prefs.js (サーバー側) と、public/js/wkt-player.js・wkt-prefs.js (ブラウザ側) が同じ考え方になっていることも見る。
// 使い方: node playback-prefs.js [ソースのパス。既定 ../src]
"use strict";
const path = require("path"), assert = require("assert"), fs = require("fs");
const SRC = path.resolve(process.argv[2] || "../src");
const P = require(path.join(SRC, "server", "playback-prefs.js"));
const L = require(path.join(SRC, "public", "js", "wkt-player.js"));
let n = 0; const t = (name, f) => { f(); n++; };

t("サーバー名の既定の順は、サーバー側・プレーヤー・設定画面で同じ", () => {
  assert.deepEqual(P.SERVERS, L.SERVERS);
  const prefs = fs.readFileSync(path.join(SRC, "public", "js", "wkt-prefs.js"), "utf8");
  const ids = [...prefs.matchAll(/\{ id: "([a-z0-9-]+)", name:/g)].map((m) => m[1]);
  assert.deepEqual(ids, P.SERVERS, "wkt-prefs.js の SERVERS");
  const qs = [...prefs.matchAll(/\["(auto|best|\d+)", "/g)].map((m) => m[1]);
  assert.deepEqual(qs, P.QUALITIES, "wkt-prefs.js の画質の選択肢");
});

t("parseServers: 無い・空・壊れた値は既定の順 (custom=false)", () => {
  for (const v of [undefined, null, "", "x", "..", "nope.nada", 123, {}, []]) {
    const r = P.parseServers(v);
    assert.deepEqual(r.order, P.SERVERS); assert.equal(r.custom, false, JSON.stringify(v));
  }
});
t("parseServers: 書いたものが先頭、残りは既定の順で後ろに足す", () => {
  const r = P.parseServers("siawaseok.freemake");
  assert.deepEqual(r.order, ["siawaseok", "freemake", "invidious", "acethinker", "rapidapi", "min-tube2-api"]);
  assert.equal(r.custom, true);
  assert.deepEqual(P.parseServers("min-tube2-api").order, ["min-tube2-api", "invidious", "acethinker", "freemake", "siawaseok", "rapidapi"]);
});
t("parseServers: 重複・知らない名前・大文字は無視 (全サーバーが1回ずつ)", () => {
  const r = P.parseServers("rapidapi.rapidapi.EVIL.Invidious.acethinker.__proto__");
  assert.deepEqual(r.order, ["rapidapi", "acethinker", "invidious", "freemake", "siawaseok", "min-tube2-api"]);
  for (const v of ["a.b.c", "siawaseok.siawaseok.siawaseok", "constructor.toString"]) {
    const o = P.parseServers(v).order;
    assert.equal(o.length, P.SERVERS.length); assert.equal(new Set(o).size, P.SERVERS.length);
  }
});

t("parseQuality: 決めた値だけ通し、あとは auto", () => {
  for (const q of P.QUALITIES) assert.equal(P.parseQuality(q), q);
  for (const v of [undefined, null, "", "AUTO", "999", "720p", "<script>", 720, [], "720 "]) assert.equal(P.parseQuality(v), "auto", JSON.stringify(v));
});

const S = (name, container, url) => ({ url: url || "http://x/" + name + container, name, container });
t("parseQualityName", () => {
  assert.deepEqual(P.parseQualityName("1080p60"), { height: 1080, fps: 60 });
  assert.deepEqual(P.parseQualityName("720p"), { height: 720, fps: 0 });
  assert.deepEqual(P.parseQualityName("344p29"), { height: 344, fps: 29 });
  for (const nm of ["Default", "HLS", "High Quality", "", undefined, null, "128kbps"]) assert.equal(P.parseQualityName(nm).height, 0, String(nm));
});

const streams = [
  S("360p", "統合"), S("720p", "mp4"), S("1080p60", "mp4"), S("1080p", "webm"), S("480p", "mp4"),
  S("2160p", "webm"), S("HLS", "m3u8"),
];
t("pickStreamIndex: auto や正しくない値は -1 (今までの選び方に任せる)", () => {
  for (const q of ["auto", "x", undefined, null, "720p"]) assert.equal(P.pickStreamIndex(streams, q), -1, String(q));
  assert.equal(P.pickStreamIndex(null, "720"), -1); assert.equal(P.pickStreamIndex([], "720"), -1);
});
t("pickStreamIndex: 数字は「その高さ以下で一番大きいもの」", () => {
  assert.equal(streams[P.pickStreamIndex(streams, "720")].name, "720p");
  assert.equal(streams[P.pickStreamIndex(streams, "1080")].name, "1080p60", "同じ高さなら fps が高い方");
  assert.equal(streams[P.pickStreamIndex(streams, "480")].name, "480p");
  assert.equal(streams[P.pickStreamIndex(streams, "360")].name, "360p");
  assert.equal(streams[P.pickStreamIndex(streams, "1080")].container, "mp4");
});
t("pickStreamIndex: 無いときは、それより上で一番小さいもの", () => {
  assert.equal(streams[P.pickStreamIndex(streams, "240")].name, "360p");
  assert.equal(streams[P.pickStreamIndex(streams, "144")].name, "360p");
});
t("pickStreamIndex: best は一番高いもの(HLSは選ばない)", () => {
  assert.equal(streams[P.pickStreamIndex(streams, "best")].name, "2160p");
});
t("pickStreamIndex: 同じ高さなら 統合 → fps → mp4 の順", () => {
  const s = [S("720p", "mp4"), S("720p", "統合"), S("720p60", "webm")];
  assert.equal(s[P.pickStreamIndex(s, "720")].container, "統合");
  const s2 = [S("720p", "webm"), S("720p", "mp4")];
  assert.equal(s2[P.pickStreamIndex(s2, "720")].container, "mp4");
  const s3 = [S("720p", "mp4"), S("720p60", "webm")];
  assert.equal(s3[P.pickStreamIndex(s3, "720")].name, "720p60");
});
t("pickStreamIndex: URLが無い・HLS・画質名が読めないものは選ばない", () => {
  const s = [{ url: "", name: "720p", container: "mp4" }, S("HLS", "m3u8"), S("Default", "統合"), S("High Quality", "mp4"), { url: "http://x/m.m3u8", name: "480p", container: "mp4" }];
  assert.equal(P.pickStreamIndex(s, "720"), -1);
  assert.equal(P.pickStreamIndex(s, "best"), -1);
});
t("pickStreamIndex: 音声が1本も無いときは、映像だけのストリームを選ばない", () => {
  assert.equal(streams[P.pickStreamIndex(streams, "720", { hasAudio: false })].container, "統合");
  assert.equal(P.pickStreamIndex([S("720p", "mp4"), S("1080p", "mp4")], "720", { hasAudio: false }), -1);
  assert.equal(P.pickStreamIndex(streams, "720", { hasAudio: true }), 1);
});

t("fromRequest: Cookie から読む (cookie-parser 済み・無い・壊れた)", () => {
  assert.deepEqual(P.fromRequest({ cookies: { wktServers: "siawaseok", wktQuality: "720" } }),
    { order: ["siawaseok", "invidious", "acethinker", "freemake", "rapidapi", "min-tube2-api"], custom: true, quality: "720" });
  for (const r of [{}, { cookies: {} }, null, undefined, { cookies: { wktServers: 5, wktQuality: {} } }]) {
    const x = P.fromRequest(r); assert.deepEqual(x.order, P.SERVERS); assert.equal(x.custom, false); assert.equal(x.quality, "auto");
  }
});

// ---- ブラウザ側 (wkt-player.js) の、優先順位つきの次のサーバー
t("serverOrderFrom: サーバー側 parseServers と同じ結果", () => {
  for (const v of ["", "siawaseok.freemake", "rapidapi.rapidapi.EVIL.Invidious.acethinker", "a.b", "min-tube2-api"]) {
    assert.deepEqual(L.serverOrderFrom(v), P.parseServers(v).order, v);
  }
  assert.deepEqual(L.serverOrderFrom(undefined), L.SERVERS);
});
t("nextServer: order を渡すとその順、渡さなければ今までどおり", () => {
  assert.equal(L.nextServer([], "invidious"), "acethinker");
  const order = L.serverOrderFrom("siawaseok.freemake");
  assert.equal(L.nextServer([], "siawaseok", order), "freemake");
  assert.equal(L.nextServer(["siawaseok", "freemake"], "freemake", order), "invidious");
  // 全サーバーを1回ずつで止まる (無限ループしない)
  let cur = order[0], seen = [cur], steps = 0;
  while (true) { const s = L.nextServer(seen, cur, order); if (!s) break; seen.push(s); cur = s; steps++; }
  assert.equal(steps, order.length - 1); assert.deepEqual(seen, order);
});

// ---- 5つの設定画面のテンプレートに、設定欄の入れ物とスクリプトが入っている
t("再生方法の設定画面5つに、設定欄の入れ物(保存ボタンの前)とスクリプトがある", () => {
  const files = { "views/tube/home.ejs": "saveButton", "views/tube/watch.ejs": "saveSettings", "views/tube/mattev.ejs": "saveSettings",
    "views/tube/umekomi/edu.ejs": "saveSettings", "views/tube/umekomi/nocookie.ejs": "saveSettings" };
  for (const [f, btn] of Object.entries(files)) {
    const s = fs.readFileSync(path.join(SRC, f), "utf8");
    assert.equal((s.match(/id="wktPrefsMount"/g) || []).length, 1, f + ": 入れ物は1つ");
    assert.equal((s.match(/\/js\/wkt-prefs\.js/g) || []).length, 1, f + ": スクリプトは1回");
    const mount = s.indexOf('id="wktPrefsMount"'), save = s.search(new RegExp('<button[^>]*id="' + btn + '"'));
    assert.ok(mount > 0 && save > mount, f + ": 入れ物は保存ボタンより前");
    assert.ok(s.includes('name="playbackMode"'), f + ": 再生方法のラジオがある");
  }
});

console.log("playback-prefs OK " + n);
