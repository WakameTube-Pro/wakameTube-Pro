// YouTube の動画情報が取れなくても(サーバーのIPが拒否された・返事が無い)、動画ページが出ることの確認。
// 本物の server.js を起動し、動画URLの取得・YouTube・oEmbed を偽物にする。外部通信なし。
// 使い方: node video-info.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), assert = require("assert");
const root = path.resolve(process.argv[2] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); };

process.env.SESSION_SECRET = "x".repeat(40);
process.env.YT_INFO_TIMEOUT_MS = "300";
const chat = require.resolve(path.join(root, "server/chat/index.js"));
require.cache[chat] = { id: chat, filename: chat, loaded: true, exports: { get: () => ({ closed: "test" }) } };
const out = console.log; const logs = [];
console.log = (...a) => logs.push(a.join(" ")); console.error = console.warn = (...a) => logs.push(a.join(" "));

let oembed = { title: "oEmbedの題名", author_name: "投稿者さん" };
const axios = require(require.resolve("axios", { paths: [root] }));
axios.get = async (url) => { if (url.includes("/oembed?") && oembed) return { data: oembed }; throw new Error("offline"); };
const wk = require(path.join(root, "server/wakame.js")), yt = require(path.join(root, "server/youtube.js"));
let streams = 0, streamFails = false, info;
wk.getYouTube = async () => { streams++; if (streamFails) throw new Error("取得失敗のテスト"); return { streamUrls: [{ url: "https://x.example/videoplayback?v=1", name: "360p", container: "統合" }], audioUrls: [] }; };
yt.infoGet = () => info();
const blocked = () => Promise.reject(new Error("Sign in to confirm you’re not a bot"));
const full = async () => ({ primary_info: { title: { text: "本物の題名" } }, secondary_info: { owner: { author: { id: "UCabcdefghij", name: "本物のチャンネル", thumbnails: [{ url: "/i.png" }] } } }, watch_next_feed: [] });

const app = require(path.join(root, "server.js"));
const cookie = "wkt_session=" + require(path.join(root, "server/auth.js")).createSessionToken();

(async () => {
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const get = async (p) => { const r = await fetch("http://127.0.0.1:" + srv.address().port + p, { headers: { cookie } }); return { status: r.status, body: await r.text() }; };
  let id = 0; const next = () => "AAAAAAAAA" + String(10 + id++);
  try {
    for (const [label, fn] of [["拒否される", blocked], ["返事が来ない", () => new Promise(() => {})], ["中身が空", async () => ({})]]) {
      info = fn; logs.length = 0;
      let v = next(), r = await get("/wkt/watch/" + v);
      ok(r.status === 200, label + ": 通常再生のページが出る");
      ok(r.body.includes('src="https://x.example/videoplayback?v=1"'), label + ": 動画のURLが入る");
      ok(r.body.includes("oEmbedの題名") && r.body.includes("投稿者さん"), label + ": タイトルと投稿者は oEmbed で補う");
      ok(r.body.includes("簡易表示しています"), label + ": 簡易表示の知らせ");
      ok(!r.body.includes('href="/wkt/c/"'), label + ": 空のチャンネルへのリンクは出さない");
      if (label !== "中身が空") ok(logs.some((l) => l.includes("動画情報の取得に失敗 (" + v)), label + ": 原因がログに残る");
      const before = streams; await get("/wkt/watch/" + v);
      ok(streams === before + 1, label + ": 欠けたページはキャッシュしない");
      for (const mode of ["edu", "nocookie"]) {
        r = await get(`/wkt/yt/${mode}/${next()}`);
        ok(r.status === 200 && /<iframe[^>]+youtube(education|-nocookie)\.com\/embed\//.test(r.body), label + ": " + mode + " 再生のページが出る");
        ok(r.body.includes("oEmbedの題名") && !r.body.includes('href="/wkt/c/"'), label + ": " + mode + " のタイトル");
      }
    }
    info = blocked; oembed = null;
    let r = await get("/wkt/watch/" + next());
    ok(r.status === 200 && r.body.includes("タイトルを取得できませんでした"), "oEmbed も失敗: それでもページは出る");

    info = full; oembed = { title: "使われないはず" };
    const v = next(); r = await get("/wkt/watch/" + v);
    ok(r.body.includes("本物の題名") && r.body.includes('href="/wkt/c/UCabcdefghij"') && !r.body.includes("簡易表示しています") && !r.body.includes("使われないはず"), "情報が取れるときは、今までどおり");
    const before = streams; await get("/wkt/watch/" + v);
    ok(streams === before, "情報が取れたページは、今までどおりキャッシュする");

    streamFails = true; logs.length = 0;
    const bad = next(); r = await get("/wkt/watch/" + bad + "?server=freemake");
    ok(r.status === 500 && r.body.includes('id="wktErrorConfig"') && r.body.includes('"server":"freemake"'), "動画URLが取れないとき: 自動切替の情報を持つ失敗画面");
    ok(logs.some((l) => l.includes("動画ページを表示できません (" + bad + " / freemake)")), "失敗の原因がログに残る");
  } finally { srv.close(); }
  out("video-info OK " + n);
  process.exit(0);
})().catch((e) => { out("NG:", e && e.stack || e); process.exit(1); });
