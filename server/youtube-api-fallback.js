"use strict";

// ============================================================
// YouTube API フォールバック (wakameTube-Pro 内部実装)
// ============================================================
// すべての Invidious 系 API が失敗したときの「最終手段」として使う。
// 既存の server/youtube.js (youtubei.js) をラップして動画情報を取得する。
//
// エンドポイント:
//   GET /api/youtube-fallback/videos/:id          → 動画詳細 + 関連動画
//   GET /api/youtube-fallback/shorts/:id          → ショート動画詳細 + 次の動画3本
//   GET /api/youtube-fallback/search?q=...        → 動画・ショート検索
//   GET /api/youtube-fallback/channels/:id        → チャンネル情報
//   GET /api/youtube-fallback/trending?type=...   → 急上昇
// ============================================================

const serverYt = require("./youtube.js");
const trendSource = require("./trend-source.js");
const { fullDescription, descriptionToHtml } = require("./description.js");

// 短時間メモリキャッシュ (同じ動画への連続アクセスを減らす)
const cache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5分

function cacheGet(key) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.data;
  cache.delete(key);
  return null;
}
function cacheSet(key, data, ttl = CACHE_TTL_MS) {
  if (cache.size >= 200) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), ttl, data });
}

function parseDuration(str) {
  if (!str) return 0;
  const parts = String(str).split(":");
  if (![1, 2, 3].includes(parts.length) || parts.some((p) => !/^\d+$/.test(p))) return 0;
  const values = parts.map(Number);
  if (values.some((n) => !Number.isSafeInteger(n))) return 0;
  if (parts.length === 3) return values[0] * 3600 + values[1] * 60 + values[2];
  if (parts.length === 2) return values[0] * 60 + values[1];
  return values[0];
}

function firstText(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== "") return String(value);
  }
  return "";
}

// 秒 → "m:ss" / "h:mm:ss"
function secondsToDurationText(sec) {
  const n = Math.floor(Number(sec) || 0);
  if (n <= 0) return "";
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  const s = n % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

// 後方互換: 旧名はミリ秒を受け取っていた
function msToDurationText(ms) {
  return secondsToDurationText((Number(ms) || 0) / 1000);
}

/**
 * server/youtube.js の infoGet() 結果を videoInfo 形式に変換
 */
function convertVideoInfo(Info, videoId) {
  if (!Info) return null;

  const primaryInfo = Info.primary_info || {};
  const channels = Info.channels || [];
  const channel = channels[0] || {};
  const watch_next_feed = Info.watch_next_feed || [];
  const description = fullDescription(Info);
  const duration = primaryInfo?.duration?.text || "";
  const durationSec = parseDuration(duration);

  const recommendedVideos = watch_next_feed
    .filter((v) => v && (v.videoId || v.id))
    .slice(0, 20)
    .map((v) => ({
      videoId: v.videoId || v.id || "",
      title: v.title?.text || (typeof v.title === "string" ? v.title : ""),
      channelName: v.author?.name || v.authorName || "",
      channelId: v.author?.id || v.authorId || "",
      thumbnail: v.thumbnail || "",
      duration: v.duration?.text || (typeof v.duration === "string" ? v.duration : ""),
      viewCount: firstText(v.view_count?.text, v.viewCount),
      publishedText: v.published?.text || "",
      embedUrl: v.videoId ? `https://www.youtube-nocookie.com/embed/${v.videoId}?autoplay=1` : "",
    }));

  return {
    title: primaryInfo?.title?.text || "",
    channels,
    channelId: channel.id || "",
    channelIcon: channel.icon || "",
    channelName: channel.name || "",
    channelSubsc: channel.subsc || "",
    published: primaryInfo?.published || "",
    viewCount: primaryInfo?.view_count?.view_count?.text || "",
    likeCount: primaryInfo?.menu?.top_level_buttons?.short_like_count || primaryInfo?.menu?.top_level_buttons?.like_count || Info.basic_info?.like_count || "",
    description,
    // このAPIの応答を別の画面でHTMLに埋め込んでも、上流の文字列をそのまま
    // スクリプト/HTMLとして解釈させない。通常の動画ページと同じ変換を使う。
    descriptionHtml: descriptionToHtml(description, { timestamps: true }),
    watch_next_feed: recommendedVideos,
    duration,
    durationSec,
    isShort: durationSec > 0 && durationSec <= 60,
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1`,
    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    comments: [],
    commentCount: 0,
    source: "yt-api-fallback",
  };
}

/**
 * 動画詳細を取得 (フォールバック用)
 */
async function getVideoInfo(videoId) {
  const key = "video:" + videoId;
  const hit = cacheGet(key);
  if (hit) return hit;

  const Info = await serverYt.infoGet(videoId);
  if (!Info) throw new Error("動画情報を取得できませんでした");

  const info = convertVideoInfo(Info, videoId);
  const videoData = {
    streamUrls: [], // フォールバックでは直接ストリームURLは返さない (embedUrl を使う)
    hasFallback: true,
    fallbackEmbedUrl: info.embedUrl || `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1`,
    source: "yt-api-fallback",
  };
  const out = { videoInfo: info, videoData, source: "yt-api-fallback" };
  cacheSet(key, out);
  return out;
}

/**
 * ショート動画詳細を取得
 */
async function getShortsInfo(videoId) {
  const key = "shorts:" + videoId;
  const hit = cacheGet(key);
  if (hit) return hit;

  const Info = await serverYt.infoGet(videoId);
  if (!Info) throw new Error("動画情報を取得できませんでした");

  const info = convertVideoInfo(Info, videoId);
  info.isShort = true;
  info.durationSec = parseDuration(info.duration || "");
  info.duration = info.duration || "";

  const videoData = {
    streamUrls: [],
    hasFallback: true,
    fallbackEmbedUrl: info.embedUrl || `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&mute=1&controls=0&loop=1&playlist=${videoId}&playsinline=1&enablejsapi=1&rel=0`,
    source: "yt-api-fallback",
  };
  const out = { videoInfo: info, videoData, source: "yt-api-fallback" };
  cacheSet(key, out);
  return out;
}

/**
 * 検索 (フォールバック用)
 */
async function searchVideos(q, limit = 20) {
  const key = `search:${q}:${limit}`;
  const hit = cacheGet(key);
  if (hit) return hit;

  const data = await serverYt.search(q, 1, {}) || {};
  const items = (Array.isArray(data.results) ? data.results : []).slice(0, limit);
  const results = items.map(v => ({
    id: v.videoId || v.id || "",
    title: v.title?.text || (typeof v.title === "string" ? v.title : ""),
    type: v.type || "video",
    isShort: v.isShort === true || (v.lengthSeconds != null && v.lengthSeconds <= 60),
    channelName: v.author?.name || v.authorName || "",
    channelId: v.author?.id || v.authorId || "",
    thumbnail: v.thumbnail || "",
    duration: v.lengthSeconds ? secondsToDurationText(v.lengthSeconds) : "",
    viewCount: firstText(v.viewCountText, v.viewCount),
    embedUrl: v.videoId ? `https://www.youtube-nocookie.com/embed/${v.videoId}?autoplay=1` : "",
  }));
  const out = { results, continuation: null, source: "yt-api-fallback" };
  cacheSet(key, out);
  return out;
}

/**
 * チャンネル情報 (動画ID用の infoGet ではなく getChannel / getChannelTab を使う)
 */
async function getChannelInfo(channelId, tab = "videos") {
  const key = `channel:${channelId}:${tab}`;
  const hit = cacheGet(key);
  if (hit) return hit;

  try {
    const channelData = await serverYt.getChannel(channelId);
    if (!channelData) return { data: {}, source: "yt-api-fallback" };
    // home 以外のタブは、動画一覧も含めて同じチャンネルAPIから取得する。
    // 既定の videos を infoGet(channelId) で代用すると、チャンネルではなく動画として
    // 扱われてしまうため、getChannelTab を必ず使う。
    const tabData = tab && tab !== "home" ? await serverYt.getChannelTab(channelId, tab) : null;
    const data = {
      ...channelData,
      tab,
      ...(tabData && Array.isArray(tabData.items) ? { items: tabData.items } : {}),
    };
    const out = { data, source: "yt-api-fallback" };
    cacheSet(key, out);
    return out;
  } catch (e) {
    return { data: {}, source: "yt-api-fallback" };
  }
}

/**
 * 急上昇 (共通の急上昇データ取得元を使う)
 */
async function getTrending(type = "default") {
  const kind = ["default", "music", "gaming", "live"].includes(type) ? type : "default";
  try {
    const all = await trendSource.get();
    const base = all && all.topVideos_base64 ? all.topVideos_base64 : {};
    const data = kind === "live"
      ? (all && Array.isArray(all.topVideos_inv) ? all.topVideos_inv : [])
      : (Array.isArray(base[kind === "default" ? "trending" : kind]) ? base[kind === "default" ? "trending" : kind] : []);
    return { data, type: kind, source: "yt-api-fallback" };
  } catch (e) {
    return { data: [], type: kind, source: "yt-api-fallback" };
  }
}

module.exports = {
  BASE: "wakameTube-Pro internal",
  getVideoInfo,
  getShortsInfo,
  searchVideos,
  getChannelInfo,
  getTrending,
  convertVideoInfo,
  parseDuration,
  firstText,
  secondsToDurationText,
  msToDurationText,
};
