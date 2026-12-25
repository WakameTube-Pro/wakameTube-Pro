// YouTube から直接取れないとき(Render で拒否される状況)に、予備(server/yt-backup.js)で各画面が出ることを確認する。
// 本物の server.js に、偽の YouTube(403)・偽の YouTube Data API・偽の Invidious をつないで開く。外部通信なし。
// 使い方: node yt-backup.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), assert = require("assert");
const root = path.resolve(process.argv[2] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); process.stdout.write("  ✓ " + m + "\n"); };

process.env.FIRST_FORM = "off";
process.env.SESSION_SECRET = "x".repeat(40);
delete process.env.YOUTUBE_API_KEY;
const chat = require.resolve(path.join(root, "server/chat/index.js"));
require.cache[chat] = { id: chat, filename: chat, loaded: true, exports: { get: () => ({ closed: "test" }) } };

const VID = "AAAAAAAAAAA", CH = "UCabcdefghijklmnopqrstuv", PL = "PLabcdefghijklmnop";
const calls = [];
let invidiousDown = false, commentsDisabled = false;
const axios = require(require.resolve("axios", { paths: [root] }));

// ---- 偽の Invidious ----
const invVid = (id, title) => ({ type: "video", videoId: id, title, author: "Invチャンネル", authorId: CH, lengthSeconds: 125, viewCount: 12345, viewCountText: "1.2万", publishedText: "3日前",
  authorThumbnails: [{ url: "/ggpht/abc" }] });
function invidious(p) {
  if (p === `videos/${VID}`) return { title: "Inv動画の題名", description: "Invの概要", published: 1760000000, viewCount: 5000, likeCount: 30, author: "Invチャンネル", authorId: CH, subCountText: "1.5万",
    authorThumbnails: [{ url: "https://yt3.ggpht.com/a" }], recommendedVideos: [invVid("BBBBBBBBBBB", "Invの関連動画")] };
  if (p === `comments/${VID}`) return { comments: [{ author: "Inv太郎", authorId: CH, content: "Invのコメント <b>x</b>", likeCount: 7, publishedText: "1日前", isPinned: true, replies: { replyCount: 2 } }] };
  if (p === "search") return [invVid("CCCCCCCCCCC", "Invの検索結果"), { type: "channel", author: "Inv検索チャンネル", authorId: CH, subCount: 100, videoCount: 5, authorThumbnails: [{ url: "//yt3.ggpht.com/c" }] },
    { type: "playlist", title: "Inv検索の再生リスト", playlistId: PL, videoCount: 3, videos: [{ videoId: "DDDDDDDDDDD" }] }];
  if (p === `channels/${CH}`) return { author: "Invチャンネル", authorId: CH, subCount: 15000, description: "説明", authorThumbnails: [{ url: "https://yt3.ggpht.com/a" }] };
  if (p === `channels/${CH}/videos`) return { videos: [invVid("EEEEEEEEEEE", "Invの新着")] };
  if (p === `channels/${CH}/playlists`) return { playlists: [{ title: "Invの再生リストタブ", playlistId: PL, videoCount: 2 }] };
  if (p === `playlists/${PL}`) return { title: "Invの再生リスト", author: "Invチャンネル", authorId: CH, videos: [{ videoId: "FFFFFFFFFFF", title: "Invの1本目", lengthSeconds: 61, author: "Invチャンネル", authorId: CH }] };
  return null;
}

// ---- 偽の YouTube Data API ----
const apiVid = (id, title) => ({ id, snippet: { title, channelId: CH, channelTitle: "公式チャンネル", description: "公式の概要 https://example.com/very/long", publishedAt: "2026-01-02T03:00:00Z", categoryId: "10" },
  statistics: { viewCount: "1234567", likeCount: "8900" }, contentDetails: { duration: "PT1H2M3S" } });
function dataApi(resource, q) {
  if (resource === "videos") return { items: q.chart ? [apiVid("GGGGGGGGGGG", "公式の人気動画")] : String(q.id).split(",").map((id) => apiVid(id, id === VID ? "公式の題名" : "公式の動画 " + id[0])) };
  if (resource === "channels") return { items: [{ id: CH, snippet: { title: "公式チャンネル", customUrl: "@koushiki", description: "説明", thumbnails: { medium: { url: "https://yt3.ggpht.com/k" } } }, statistics: { subscriberCount: "123000", videoCount: "42" }, brandingSettings: {} }] };
  if (resource === "playlistItems") return { items: [{ snippet: { title: "公式の1本目", videoOwnerChannelId: CH, videoOwnerChannelTitle: "公式チャンネル", resourceId: { videoId: "HHHHHHHHHHH" } }, contentDetails: { videoId: "HHHHHHHHHHH" } }] };
  if (resource === "playlists") return { items: [{ id: PL, snippet: { title: "公式の再生リスト", channelId: CH, channelTitle: "公式チャンネル", thumbnails: {} }, contentDetails: { itemCount: 1 } }] };
  if (resource === "commentThreads") {
    if (commentsDisabled) throw Object.assign(new Error("403"), { response: { data: { error: { errors: [{ reason: "commentsDisabled" }] } } } });
    return { items: [{ snippet: { channelId: CH, totalReplyCount: 3, topLevelComment: { snippet: { authorDisplayName: "公式花子", authorChannelId: { value: CH }, textDisplay: "公式のコメント", likeCount: 12, publishedAt: "2026-12-01T00:00:00Z" } } } }] };
  }
  if (resource === "search") return { items: [{ id: { videoId: "IIIIIIIIIII" }, snippet: {} }, { id: { channelId: CH }, snippet: { title: "公式&amp;検索チャンネル", thumbnails: {} } }, { id: { playlistId: PL }, snippet: { title: "公式の検索再生リスト", channelTitle: "c" } }] };
  return { items: [] };
}

axios.get = async (url, opts = {}) => {
  url = String(url);
  if (url.includes("apis/Invidious/yes.json")) return { data: ["https://inv.example.com"] };
  if (url.startsWith("https://www.googleapis.com/youtube/v3/")) {
    const resource = url.slice("https://www.googleapis.com/youtube/v3/".length);
    assert.strictEqual(opts.headers["X-Goog-Api-Key"], "test-key");
    calls.push("api:" + resource);
    return { data: dataApi(resource, opts.params) };
  }
  if (url.startsWith("https://inv.example.com/api/v1/")) {
    const p = url.slice("https://inv.example.com/api/v1/".length);
    calls.push("inv:" + p);
    const data = invidiousDown ? null : invidious(p);
    if (!data) throw new Error("503");
    return { data };
  }
  throw new Error("network blocked: " + url);
};

const logs = [];
const out = console.log; console.log = () => {}; console.warn = () => {}; console.error = (...a) => logs.push(a.join(" "));
const yt = require(path.join(root, "server/youtube.js"));
const wk = require(path.join(root, "server/wakame.js"));
wk.getYouTube = async () => ({ streamUrls: [{ url: "/x.mp4", name: "360p", container: "統合" }], audioUrls: [] });
// 直接の YouTube は、Render で起きるのと同じように 403
const refuse = async () => { throw new Error("Request failed with status code 403"); };
yt.setClient({ getInfo: refuse, getComments: refuse, search: refuse, getChannel: refuse, getPlaylist: refuse });
const app = require(path.join(root, "server.js"));
const token = require(path.join(root, "server/auth.js")).createSessionToken();

(async () => {
  const srv = app.listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const get = async (p) => { const r = await fetch(base + p, { headers: { cookie: `wkt_session=${token}` }, redirect: "manual" }); return { status: r.status, body: await r.text(), location: r.headers.get("location") }; };
  const has = async (p, words, label) => {
    const r = await get(p);
    const missing = words.filter((w) => !r.body.includes(w));
    ok(r.status === 200 && !missing.length, `${label}: ${p} (${r.status}${missing.length ? " 無い: " + missing.join(", ") : ""})`);
    return r.body;
  };

  // ① キーなし: Invidious で取る
  let body = await has(`/wkt/watch/${VID}`, ["Inv動画の題名", "Invの関連動画", "Invの概要", "Invチャンネル", "チャンネル登録者数 1.5万人", "5,000 回視聴"], "キーなし・動画ページ");
  ok(!body.includes("簡易表示しています"), "「簡易表示」にならない");
  await has(`/wkt/back/next/${VID}`, ["Invの関連動画", "/wkt/back/yt3/abc"], "キーなし・関連動画の枠");
  body = await has(`/wkt/back/comment/${VID}`, ["Invのコメント &lt;b&gt;x&lt;/b&gt;", "Inv太郎", "固定されたコメント", "返信 2件"], "キーなし・コメント(タグは文字として出す)");
  await has("/wkt/s?q=test", ["Invの検索結果", "Inv検索チャンネル", "Inv検索の再生リスト"], "キーなし・検索");
  await has("/wkt/back/search?q=test", ["Invの検索結果"], "キーなし・動画ページ内の検索");
  await has(`/wkt/c/${CH}`, ["Invチャンネル", "Invの新着", "チャンネル登録者数 1.5万人"], "キーなし・チャンネル");
  await has(`/wkt/c/${CH}/tab/videos`, ['"Invの新着"', '"2:05"'], "キーなし・チャンネルの動画タブ");
  await has(`/wkt/c/${CH}/tab/playlists`, ["Invの再生リストタブ"], "キーなし・再生リストタブ");
  await has(`/wkt/p/${PL}`, ["Invの再生リスト", "Invの1本目", "1:01"], "キーなし・再生リスト");
  await has(`/wkt/yt/edu/${VID}`, ["Inv動画の題名", "Invの関連動画"], "キーなし・Edu再生");
  ok(logs.some((l) => l.includes("予備を使います") && l.includes("403")), "理由(403)がログに出る");
  ok(!calls.some((c) => c.startsWith("api:")), "キーが無ければ、公式APIは呼ばない");

  // ② キーあり: 公式APIで取る(Invidious が全部止まっていても出る)
  process.env.YOUTUBE_API_KEY = "test-key";
  invidiousDown = true;
  calls.length = 0;
  const VID2 = "JJJJJJJJJJJ"; // 動画ページのキャッシュに当たらない別の動画
  await has(`/wkt/watch/${VID2}`, ["公式の動画 J", "公式の概要", "公式チャンネル", "チャンネル登録者数 12万人", "1,234,567 回視聴", "公式の人気動画", "公式の動画 H", "1:02:03"], "キーあり・動画ページと関連動画");
  await has(`/wkt/back/comment/${VID}`, ["公式のコメント", "公式花子", "投稿者", "返信 3件"], "キーあり・コメント");
  await has("/wkt/s?q=test", ["公式の動画 I", "公式&amp;検索チャンネル", "公式の検索再生リスト"], "キーあり・検索");
  await has(`/wkt/c/${CH}`, ["公式チャンネル", "@koushiki", "公式の動画 H"], "キーあり・チャンネル");
  await has(`/wkt/c/${CH}/tab/videos`, ["公式の動画 H"], "キーあり・チャンネルの動画タブ");
  await has(`/wkt/c/${CH}/tab/playlists`, ["公式の再生リスト"], "キーあり・再生リストタブ");
  await has(`/wkt/p/${PL}`, ["公式の再生リスト", "公式の1本目"], "キーあり・再生リスト");
  commentsDisabled = true;
  ok((await get(`/wkt/back/comment/${VID}`)).status === 200, "コメントがオフの動画は、エラーにしない");
  commentsDisabled = false;

  // ③ どこからも取れない: 今までと同じ失敗の画面(固まらない)
  delete process.env.YOUTUBE_API_KEY;
  ok((await get(`/wkt/back/comment/${VID}`)).status === 500, "全部だめなら、コメントはエラー(再試行できる)");
  ok((await get(`/wkt/back/next/${VID}`)).status === 500, "全部だめなら、関連動画の枠はエラー");
  ok((await get(`/wkt/c/${CH}/tab/videos`)).status === 500, "全部だめなら、タブは「読み込み失敗」");
  await has(`/wkt/watch/KKKKKKKKKKK`, ["簡易表示しています"], "全部だめでも、動画ページは出る");

  // ④ 直接取れる環境では、予備を呼ばない
  invidiousDown = false;
  calls.length = 0;
  yt.setClient({ getComments: async () => ({ contents: [{ comment: { author: { name: "直接" }, content: { text: "直接のコメント" } } }] }) });
  await has(`/wkt/back/comment/${VID}`, ["直接のコメント"], "直接取れるとき");
  ok(calls.length === 0, "直接取れるときは、予備に何も聞かない");
  yt.setClient({ getChannel: async () => ({ getShorts: async () => { throw new Error('Tab "shorts" not found'); } }) });
  const none = await get(`/wkt/c/${CH}/tab/shorts`);
  ok(none.status === 200 && JSON.parse(none.body).items.length === 0 && calls.length === 0, "そのタブが無いチャンネルは、失敗にせず空で返す");

  srv.close();
  console.log = out; console.log("yt-backup OK " + n);
  process.exit(0);
})().catch((e) => { process.stderr.write("NG: " + e.stack + "\n" + logs.slice(-6).join("\n") + "\n"); process.exit(1); });
