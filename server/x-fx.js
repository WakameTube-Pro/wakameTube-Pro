"use strict";

// ============================================================
// FxTwitter API ヘルパー (X / Twitter 投稿詳細の補完用)
// ------------------------------------------------------------
// Yahoo!リアルタイム検索に載っていない投稿でも、ツイートIDさえ分かれば
// 本文・画像・動画の直リンク(mp4/m3u8)・引用・統計を取得できる。
// APIキー・ログイン不要。https://api.fxtwitter.com/status/:id
//
// 取得結果は wakameTube-Pro の X画面 (views/other/x/home.ejs) が使う
// Yahoo!リアルタイム検索風の形 (fxToEntry) に変換して返す。
// ============================================================

const FX_API = "https://api.fxtwitter.com/status";
const FX_CONV_API = "https://api.fxtwitter.com/2/conversation";
const FX_UA = process.env.USER_AGENT || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const FX_TIMEOUT_MS = 8000;

/**
 * FxTwitter から投稿詳細を取得する。
 * 見つからない場合 (削除済み等) は null。通信失敗は例外を投げる。
 */
async function getFxTweet(id) {
  const clean = String(id || "");
  if (!/^\d{1,25}$/.test(clean)) return null;
  const r = await fetch(`${FX_API}/${clean}`, {
    headers: { "User-Agent": FX_UA, "Accept": "application/json" },
    signal: AbortSignal.timeout(FX_TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`FxTwitter HTTP ${r.status}`);
  const j = await r.json();
  if (j && j.code === 200 && j.tweet && j.tweet.id) return j.tweet;
  return null;
}

/**
 * FxTwitter の投稿を、X画面が使う Yahoo!リアルタイム検索風の形に直す。
 *   media[].type は "image" | "video" | "animatedGif" (Yahoo と同じ名前)
 *   media[].item.mediaUrl は再生/表示に使える直リンク (動画は mp4)
 */
function fxToEntry(t, depth = 0) {
  if (!t || !t.id || depth > 2) return null;
  const a = t.author || {};
  const media = [];
  const list = (t.media && (t.media.all || t.media.photos || t.media.videos)) || [];
  for (const m of list) {
    if (!m || !m.url) continue;
    const isPhoto = m.type === "photo";
    const isGif = m.type === "gif";
    const type = isPhoto ? "image" : (isGif ? "animatedGif" : "video");
    media.push({
      type,
      item: {
        mediaUrl: m.url,
        thumbnailImageUrl: m.thumbnail_url || (isPhoto ? m.url : ""),
        sizes: (m.width && m.height) ? { viewer: { width: m.width, height: m.height } } : null,
        duration: isPhoto ? undefined : (Number(m.duration) > 0 ? Math.round(Number(m.duration) * 1000) : undefined),
      },
    });
  }

  // raw_text.facets から返信先メンション・リンクを取り出す
  const replyMentions = [];
  const urls = [];
  for (const f of (t.raw_text && t.raw_text.facets) || []) {
    if (f.type === "mention" && f.original) replyMentions.push(String(f.original).replace(/^@/, ""));
    if (f.type === "url" && f.replacement) urls.push({ expandedUrl: f.replacement, displayUrl: f.display || f.replacement });
  }

  let createdAt = Number(t.created_timestamp) || 0;
  if (!createdAt && t.created_at) createdAt = Math.floor(Date.parse(t.created_at) / 1000) || 0;

  return {
    id: String(t.id),
    url: t.url || `https://x.com/i/status/${t.id}`,
    displayText: t.text || "",
    displayTextBody: t.text || "",
    screenName: a.screen_name || "",
    name: a.name || "",
    profileImage: a.avatar_url || "",
    badge: { show: !!a.is_blue_verified, type: a.is_blue_verified ? "blue" : "none", color: "" },
    createdAt,
    replyCount: t.replies || 0,
    rtCount: t.retweets || 0,
    likesCount: t.likes || 0,
    replyMentions,
    inReplyTo: t.replying_to_status || "",
    media,
    mediaType: media.length ? media[0].type : "",
    urls,
    quotedTweet: t.quote ? fxToEntry(t.quote, depth + 1) : undefined,
    source: "fxtwitter",
  };
}

/**
 * FxTwitter の会話取得 (スレッド + 返信)。
 * 返り値: { status, thread: [投稿...], replies: [投稿...], cursor } / 無ければ null
 */
async function getFxConversation(id) {
  const clean = String(id || "");
  if (!/^\d{1,25}$/.test(clean)) return null;
  const r = await fetch(`${FX_CONV_API}/${clean}`, {
    headers: { "User-Agent": FX_UA, "Accept": "application/json" },
    signal: AbortSignal.timeout(FX_TIMEOUT_MS),
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`FxTwitter conversation HTTP ${r.status}`);
  const j = await r.json();
  if (!j || j.code !== 200 || !j.status || !j.status.id) return null;
  return {
    status: j.status,
    thread: Array.isArray(j.thread) ? j.thread : [],
    replies: Array.isArray(j.replies) ? j.replies : [],
    cursor: (j.cursor && j.cursor.bottom) || "",
  };
}

/**
 * 会話取得の結果を、表示用の Yahoo風エントリに変換する。
 * thread には本体が含まれることがあるので取り除き、replies との重複も除く。
 */
function fxConversationEntries(conv) {
  if (!conv || !conv.status) return { thread: [], replies: [] };
  const seen = new Set([String(conv.status.id)]);
  const convert = (list, depth) => {
    const out = [];
    for (const t of list || []) {
      if (!t || !t.id || seen.has(String(t.id))) continue;
      seen.add(String(t.id));
      const e = fxToEntry(t, depth);
      if (e) out.push(e);
    }
    return out;
  };
  const thread = convert(conv.thread, 0);
  const replies = convert(conv.replies, 0);
  return { thread, replies };
}

module.exports = { getFxTweet, getFxConversation, fxToEntry, fxConversationEntries };
