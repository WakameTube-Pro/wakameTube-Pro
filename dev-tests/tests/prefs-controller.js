// 動画ページ(controllers/tube/getvideo.js + views/tube/watch.ejs・mattev.ejs)を、本物の Express + EJS で動かして、
// Cookie の設定(最初に試すサーバーの優先順位・画質)が効くことを確かめる。外部サイトへは繋がず、取得処理は偽物に差し替える。
// 使い方: node prefs-controller.js <npm install 済みの実行用ディレクトリ。既定 ../run>
"use strict";
const path = require("path"), assert = require("assert");
const root = path.resolve(process.argv[2] || "../run");
const log = console.log; console.log = () => {}; console.error = () => {}; // サーバー側のログは出さない
let n = 0; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); }; const ok = (c, m) => { n++; assert.ok(c, m); };

// ---- 偽の取得処理: どのサーバー(api)が呼ばれたかを記録する
let calls = [], failApis = new Set(), delayMs = 0;
const videoData = (api) => ({
  streamUrls: [
    { url: `http://s/${api}/360c`, name: "360p", container: "統合" },
    { url: `http://s/${api}/720v`, name: "720p", container: "mp4" },
    { url: `http://s/${api}/1080v`, name: "1080p60", container: "mp4" },
    { url: `http://s/${api}/hls`, name: "HLS", container: "m3u8" },
  ],
  audioUrls: [{ url: `http://s/${api}/audio`, name: "128kbps", container: "m4a" }],
});
function stub(rel, exports) { const p = require.resolve(path.join(root, rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports }; }
stub("server/wakame.js", { getYouTube: async (id, api) => { calls.push(api); if (delayMs) await new Promise((r) => setTimeout(r, delayMs)); if (failApis.has(api)) throw new Error("fail " + api); return videoData(api); } });
stub("server/youtube.js", {
  infoGet: async () => ({ primary_info: { title: { text: "T" } }, basic_info: {}, watch_next_feed: [] }),
  normalizeWatchNextFeed: () => [], extractChannels: () => [{ id: "UC1", icon: "", name: "ch", subsc: "" }],
});

const express = require(path.join(root, "node_modules", "express"));
const cookieParser = require(path.join(root, "node_modules", "cookie-parser"));
const app = express();
app.use(cookieParser());
app.set("views", path.join(root, "views")); app.set("view engine", "ejs");
app.locals.appVersion = "t"; app.locals.version = "t"; app.locals.isOutdated = false;
app.use("/watch", require(path.join(root, "controllers", "tube", "getvideo.js")));

// 動画IDは毎回変える (メモリキャッシュの影響を受けないように)
let seq = 0; const vid = () => "ID" + String(++seq).padStart(9, "0");
const get = async (base, id, cookie, query) => {
  calls = [];
  const r = await fetch(`${base}/watch/${id}${query || ""}`, { headers: cookie ? { cookie } : {} });
  return { status: r.status, html: await r.text() };
};
const defaultUrl = (html) => { const m = /<option value="([^"]+)"[^>]*data-default="true"/.exec(html); return m && m[1]; };
const selectedServer = (html) => { const m = /<option value="([a-z0-9-]+)"\s+selected>/.exec(html); return m && m[1]; };
const sourceUrl = (html) => { const m = /<source id="videoSrc" src="([^"]+)"/.exec(html); return m && m[1]; };

(async () => {
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = "http://127.0.0.1:" + srv.address().port;
  try {
    // 1. 何も決めていない: 今までどおり (invidious / 統合)
    let r = await get(base, vid());
    eq(r.status, 200, "200"); eq(calls, ["invidious"], "既定は invidious");
    eq(defaultUrl(r.html), "http://s/invidious/360c", "統合が既定"); eq(sourceUrl(r.html), "http://s/invidious/360c", "最初の再生も統合");
    eq(selectedServer(r.html), "invidious", "サーバー選択も invidious");
    ok(r.html.includes('id="wktPrefsMount"') && r.html.includes("/js/wkt-prefs.js"), "設定欄の入れ物とスクリプトがある");

    // 2. 優先順位: 先頭のサーバーを最初に使う
    r = await get(base, vid(), "wktServers=siawaseok.freemake");
    eq(calls, ["siawaseok"], "先頭の siawaseok"); eq(selectedServer(r.html), "siawaseok", "選択も siawaseok");
    r = await get(base, vid(), "wktServers=min-tube2-api");
    eq(calls, ["min-tube2-api"], "1つだけ書いても先頭になる");

    // 3. ?server= の指定が、優先順位より強い
    r = await get(base, vid(), "wktServers=siawaseok", "?server=freemake");
    eq(calls, ["freemake"], "?server= が優先"); eq(selectedServer(r.html), "freemake", "選択も freemake");

    // 4. 壊れた Cookie は無視して、既定 (invidious)
    for (const c of ["wktServers=evil", "wktServers=", "wktServers=%E0%A4%A", "wktServers=constructor.__proto__"]) {
      r = await get(base, vid(), c); eq(r.status, 200, c); eq(calls, ["invidious"], "壊れた値は既定: " + c);
    }

    // 5. 画質
    const q = async (v) => defaultUrl((await get(base, vid(), v ? "wktQuality=" + v : "")).html);
    eq(await q(""), "http://s/invidious/360c", "未設定=統合");
    eq(await q("auto"), "http://s/invidious/360c", "auto=統合");
    eq(await q("720"), "http://s/invidious/720v", "720");
    eq(await q("1080"), "http://s/invidious/1080v", "1080");
    eq(await q("best"), "http://s/invidious/1080v", "best (HLSは選ばない)");
    eq(await q("480"), "http://s/invidious/360c", "480 → 480以下で一番大きい360");
    eq(await q("144"), "http://s/invidious/360c", "144 → 無いので一番小さい360");
    eq(await q("abc"), "http://s/invidious/360c", "正しくない値は auto");
    r = await get(base, vid(), "wktQuality=720");
    eq(sourceUrl(r.html), "http://s/invidious/720v", "<source> も決めた画質");
    ok(/<source id="videoSrc"[^>]*type="video\/mp4"/.test(r.html), "mime");
    eq((r.html.match(/<option[^>]*data-default="true"/g) || []).length, 1, "既定の印(option)は1つだけ");

    // 6. キャッシュは利用者に依らず共有される。画質は毎回その人の設定で選び直す
    const id = vid();
    r = await get(base, id, "wktQuality=720"); eq(calls.length, 1, "1回目は取得");
    eq(defaultUrl(r.html), "http://s/invidious/720v", "1人目: 720");
    r = await get(base, id, "wktQuality=best"); eq(calls.length, 0, "2回目はキャッシュ");
    eq(defaultUrl(r.html), "http://s/invidious/1080v", "2人目: best (キャッシュでも自分の設定)");
    r = await get(base, id); eq(defaultUrl(r.html), "http://s/invidious/360c", "3人目: 設定なし");

    // 7. キャッシュを見る順も、決めた優先順位に従う (決めていなければ従来の順 siawaseok → freemake → rapidapi → invidious …)
    const id2 = vid();
    await get(base, id2, "", "?server=invidious"); await get(base, id2, "", "?server=freemake");
    r = await get(base, id2); eq(calls.length, 0, "キャッシュ使用");
    ok(r.html.includes("freemake"), "決めていない: 従来の順 → freemake が先");
    eq(selectedServer(r.html), "freemake", "従来の順では freemake");
    r = await get(base, id2, "wktServers=invidious"); eq(calls.length, 0, "キャッシュ使用");
    eq(selectedServer(r.html), "invidious", "決めた順では invidious が先");

    // 8. 同時に開いたとき、最初に試すサーバーが違う人どうしは、待機を共有しない
    const id3 = vid();
    delayMs = 150; // 取得に時間がかかっている間に、2人目が来る状況にする
    const [a, b] = await Promise.all([get(base, id3, "wktServers=acethinker"), get(base, id3, "wktServers=rapidapi")]);
    delayMs = 0;
    eq(selectedServer(a.html), "acethinker", "人Aは acethinker"); eq(selectedServer(b.html), "rapidapi", "人Bは rapidapi");
    // 同じ設定の2人は、待機を共有する (取得は1回だけ)
    const id4 = vid(); delayMs = 150; calls = [];
    const both = await Promise.all([fetch(`${base}/watch/${id4}`, { headers: { cookie: "wktServers=freemake" } }), fetch(`${base}/watch/${id4}`, { headers: { cookie: "wktServers=freemake" } })]);
    delayMs = 0; eq(both.map((x) => x.status), [200, 200], "2人とも成功"); eq(calls, ["freemake"], "同じ設定なら取得は1回だけ");

    // 9. 取得に失敗したときのエラー画面: 決めた順に並べ、案内文も変わる
    failApis = new Set(["siawaseok"]);
    r = await get(base, vid(), "wktServers=siawaseok.freemake");
    eq(r.status, 500, "取得失敗は 500");
    const opts = [...r.html.matchAll(/<option value="([a-z0-9-]+)"/g)].map((m) => m[1]);
    eq(opts, ["siawaseok", "freemake", "invidious", "acethinker", "rapidapi", "min-tube2-api"], "エラー画面のサーバー一覧は優先順位の順");
    ok(r.html.includes("再生方法の設定で決めた優先順位の順に並べています"), "案内文が変わる");
    failApis = new Set(["invidious"]);
    r = await get(base, vid());
    const opts2 = [...r.html.matchAll(/<option value="([a-z0-9-]+)"/g)].map((m) => m[1]);
    eq(opts2, ["invidious", "acethinker", "freemake", "siawaseok", "rapidapi", "min-tube2-api"], "決めていなければ従来の順");
    ok(r.html.includes("デフォルトでInvidiousを使っている"), "従来の案内文");
    failApis = new Set();

    // 10. 動画IDが正しくないときは、今までどおり 400
    r = await get(base, "bad"); eq(r.status, 400, "不正なID");

    // 11. Edu / Nocookie の Cookie は、今までどおりそれぞれの画面へ
    const red = await fetch(`${base}/watch/${vid()}`, { redirect: "manual", headers: { cookie: "playbackMode=edu; wktServers=siawaseok" } });
    eq(red.status, 302, "edu はリダイレクト"); ok(/\/yt\/edu\//.test(red.headers.get("location")), "edu の行き先");
  } finally { srv.close(); }
  console.log = log;
  log("prefs-controller OK " + n);
  process.exit(0);
})().catch((e) => { console.log = log; log("NG:", e && e.stack || e); process.exit(1); });
