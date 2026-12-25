"use strict";

// ============================================================
// YouTube API フォールバック (wakameTube-Pro 内部実装)
// ============================================================
// すべての Invidious 系 API が失敗したときの「最終手段」として使う。
// 既存の server/youtube.js (youtubei.js) をラップして動画情報を取得する。
//
// 外部サービスへの依存は一切なし。wakameTube-Pro 内部で完結する。
//
// エンドポイント:
//   GET /api/youtube-fallback/videos/:id          → 動画詳細 + 関連動画
//   GET /api/youtube-fallback/shorts/:id          → ショート動画詳細 + 次の動画3本
//   GET /api/youtube-fallback/search?q=...        → 動画・ショート検索
//   GET /api/youtube-fallback/channels/:id        → チャンネル情報
//   GET /api/youtube-fallback/trending?type=...   → 急上昇
//
// レスポンス形式は wakameTube-Pro の videoInfo 形式に合わせる。
// ============================================================

const serverYt = require("./youtube.js");

// 短時間メモリキャッシュ (同じ動画への連続アクセスを減らす)
const cache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5分

function cacheGet(key) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.data;
  return null;
}
function cacheSet(key, data, ttl = CACHE_TTL_MS) {
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), ttl, data });
}

/**
 * server/youtube.js の infoGet() をラップして動画詳細を取得
 * server/youtube.js は youtubei.js を使っており、wakameTube-Pro の
 * メイン再生パイプラインと同じ情報源を使うため最も信頼性が高い。
 */
async function getVideoInfo(videoId) {
  const Info = await serverYt.infoGet(videoId);
  if (!Info) throw new Error("動画情報を取得できませんでした");

  const primaryInfo = Info.primary_info || {};
  const channels = Info.channels || [];
  const channel = channels[0] || {};
  const watch_next_feed = Info.watch_next_feed || [];

  // 関連動画を videoInfo 形式に変換
  const recommendedVideos = (watch_next_feed || [])
    .filter((v) => v && (v.videoId || v.id))
    .slice(0, 20)
    .map((v) => ({
      videoId: v.videoId || v.id || "",
      title: v.title?.text || v.title || "",
      channelName: v.author?.name || v.authorName || "",
      channelId: v.author?.id || v.authorId || "",
      thumbnail: v.thumbnail || "",
      duration: v.duration?.text || "",
      viewCount: v.view_count?.text || v.viewCount ? String(v.viewCount) : "",
      publishedText: v.published?.text || "",
      embedUrl: v.videoId ? `https://www.youtube-nocookie.com/embed/${v.videoId}?autoplay=1` : "",
    }));

  return {
    title: primaryInfo?.title?.text || "",
    channels: channels,
    channelId: channel.id || "",
    channelIcon: channel.icon || "",
    channelName: channel.name || "",
    channelSubsc: channel.subsc || "",
    published: primaryInfo?.published || "",
    viewCount: primaryInfo?.view_count?.view_count?.text || "",
    likeCount: primaryInfo?.menu?.top_level_buttons?.short_like_count || primaryInfo?.menu?.top_level_buttons?.like_count || Info.basic_info?.like_count || "",
    description: Info.secondary_info?.description?.text || "",
    descriptionHtml: Info.secondary_info?.description?.text || "",
    watch_next_feed: recommendedVideos,
    duration: primaryInfo?.duration?.text || "",
    durationSec: parseDuration(primaryInfo?.duration?.text || ""),
    isShort: (parseDuration(primaryInfo?.duration?.text || "") > 0 && parseDuration(primaryInfo?.duration?.text || "") <= 60),
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1`,
    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    comments: [],
    commentCount: 0,
    source: "yt-api-fallback",
  };
}

function parseDuration(str) {
  if (!str) return 0;
  const parts = str.split(":").map(Number).filter(n => !isNaN(n));
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return 0;
}

function msToDurationText(sec) {
  if (!sec || sec <= 0) return "";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * 動画詳細を取得 (フォールバック用)
 */
async function getVideoInfo(videoId) {
  const Info = await serverYt.infoGet(videoId);
  if (!Info) throw new Error("動画情報を取得できませんでした");

  const info = convertVideoInfo(Info, videoId);
  const videoData = {
    streamUrls: [], // フォールバックでは直接ストリームURLは返さない (embedUrl を使う)
    hasFallback: true,
    fallbackEmbedUrl: info.embedUrl || `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1`,
    source: "yt-api-fallback",
  };
  return { videoInfo: info, videoData, source: "yt-api-fallback" };
}

/**
 * ショート動画詳細を取得
 */
async function getShortsInfo(videoId) {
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
  return { videoInfo: info, videoData, source: "yt-api-fallback" };
}

/**
 * 検索 (フォールバック用)
 * server/youtube.js の search を使用
 */
async function searchVideos(q, limit = 20) {
  const filters = {}; // 既定の検索フィルタ
  const data = await serverYt.search(q, 1, filters);
  const items = (data.results || []).slice(0, limit);
  const results = items.map(v => ({
    id: v.videoId || v.id || "",
    title: v.title?.text || v.title || "",
    type: v.type || "video",
    isShort: v.isShort === true || (v.lengthSeconds != null && v.lengthSeconds <= 60),
    channelName: v.author?.name || v.authorName || "",
    channelId: v.author?.id || v.authorId || "",
    thumbnail: v.thumbnail || "",
    duration: v.lengthSeconds ? msToDurationText(v.lengthSeconds) : "",
    viewCount: v.viewCountText || v.viewCount ? String(v.viewCount) : "",
    embedUrl: v.videoId ? `https://www.youtube-nocookie.com/embed/${v.videoId}?autoplay=1` : "",
  }));
  return { results, continuation: null, source: "yt-api-fallback" };
}

/**
 * チャンネル情報
 */
async function getChannelInfo(channelId, tab = "videos") {
  try {
    const Info = await serverYt.infoGet(channelId);
    if (!Info) return { data: {}, source: "yt-api-fallback" };
    const info = convertVideoInfo(Info, channelId);
    return { data: info, source: "yt-api-fallback" };
  } catch (e) {
    return { data: {}, source: "yt-api-fallback" };
  }
}

/**
 * 急上昇
 */
async function getTrending(type = "default") {
  try {
    const data = await serverYt.trending(type);
    return { data, source: "yt-api-fallback" };
  } catch (e) {
    return { data: [], source: "yt-api-fallback" };
  }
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

  // 関連動画を videoInfo 形式に変換
  const recommendedVideos = (watch_next_feed || [])
    .filter((v) => v && (v.videoId || v.id))
    .slice(0, 20)
    .map((v) => ({
      videoId: v.videoId || v.id || "",
      title: v.title?.text || v.title || "",
      channelName: v.author?.name || v.authorName || "",
      channelId: v.author?.id || v.authorId || "",
      thumbnail: v.thumbnail || "",
      duration: v.duration?.text || "",
      viewCount: v.view_count?.text || v.viewCount ? String(v.viewCount) : "",
      publishedText: v.published?.text || "",
      embedUrl: v.videoId ? `https://www.youtube-nocookie.com/embed/${v.videoId}?autoplay=1` : "",
    }));

  return {
    title: primaryInfo?.title?.text || "",
    channels: channels,
    channelId: channel.id || "",
    channelIcon: channel.icon || "",
    channelName: channel.name || "",
    channelSubsc: channel.subsc || "",
    published: primaryInfo?.published || "",
    viewCount: primaryInfo?.view_count?.view_count?.text || "",
    likeCount: primaryInfo?.menu?.top_level_buttons?.short_like_count || primaryInfo?.menu?.top_level_buttons?.like_count || Info.basic_info?.like_count || "",
    description: Info.secondary_info?.description?.text || "",
    descriptionHtml: Info.secondary_info?.description?.text || "",
    watch_next_feed: recommendedVideos,
    duration: primaryInfo?.duration?.text || "",
    durationSec: parseDuration(primaryInfo?.duration?.text || ""),
    isShort: (parseDuration(primaryInfo?.duration?.text || "") > 0 && parseDuration(primaryInfo?.duration?.text || "") <= 60),
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1`,
    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    comments: [],
    commentCount: 0,
    source: "yt-api-fallback",
  };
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
  msToDurationText,
};
