"use strict";

// ============================================================
// ショートフィード用の動画データ取得 (server/shorts-feed.js)
// ------------------------------------------------------------
// /wkt/shorts の縦型フィードで、1本のショートを再生するために必要な
// 「タイトル・チャンネル・再生回数」と「再生用ストリームURL」をまとめて返す。
//
//   - 情報 (タイトル等)  … server/youtube.js の infoGet (youtubei.js)
//   - ストリームURL       … server/wakame.js の getYouTube (統合 / 映像のみ + 音声)
//
// どちらかが失敗しても、取れたほうだけ返す (画面側は足りない部分を
// 検索結果のタイトルや YouTube 埋め込みで補える)。
// 結果は短時間メモリにキャッシュする (ストリームURLには有効期限があるため長くは持たない)。
// ============================================================

const serverYt = require("./youtube.js");
const wakamess = require("./wakame.js");

const CACHE_TTL_MS = 10 * 60 * 1000; // 全部そろったとき: 10分
const CACHE_PARTIAL_TTL_MS = 60 * 1000; // 一部だけのとき: 1分 (すぐ取り直せるように)
const CACHE_MAX = 300;
const INFO_TIMEOUT_MS = 9000;
const STREAM_TIMEOUT_MS = 12000;

const cache = new Map(); // videoId -> { expires, data }

function cacheGet(id) {
  const hit = cache.get(id);
  if (!hit) return null;
  if (Date.now() > hit.expires) {
    cache.delete(id);
    return null;
  }
  // よく使うものを後ろに回して、古いものから消えるようにする
  cache.delete(id);
  cache.set(id, hit);
  return hit.data;
}

function cacheSet(id, data, ttl) {
  cache.delete(id);
  cache.set(id, { expires: Date.now() + ttl, data });
  while (cache.size > CACHE_MAX) {
    cache.delete(cache.keys().next().value);
  }
}

function withTimeout(promise, ms, label) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label + " timeout")), ms);
    if (timer.unref) timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function isHls(stream) {
  return !stream || !stream.url || stream.container === "m3u8"
    || /\.m3u8|manifest/i.test(String(stream.url));
}

function qualityOf(name) {
  // "1080p30" / "426p" / "720p60" などから、高さとfpsを取り出す
  const m = String(name || "").match(/(\d{3,4})\s*p(\d{2,3})?/i);
  return m ? { height: Number(m[1]), fps: Number(m[2] || 0) } : { height: 0, fps: 0 };
}

function isMp4Container(container) {
  const c = String(container || "").toLowerCase();
  return c === "mp4" || c === "統合";
}

function videoMimeFor(container) {
  const c = String(container || "").toLowerCase();
  if (c === "webm") return "video/webm";
  if (c === "3gp") return "video/3gpp";
  return "video/mp4";
}

function audioMimeFor(container) {
  const c = String(container || "").toLowerCase();
  if (c === "webm") return "audio/webm";
  return "audio/mp4";
}

// 音声トラックを1本選ぶ。Safari でも再生しやすい mp4 (m4a) を優先し、
// ビットレートは 160kbps 以下でいちばん高いもの (無ければいちばん高いもの) を使う。
function pickAudio(audioUrls) {
  const list = (Array.isArray(audioUrls) ? audioUrls : [])
    .filter((a) => a && a.url && !/\.m3u8|manifest/i.test(String(a.url)))
    .map((a) => {
      const m = String(a.name || "").match(/([\d.]+)\s*kbps/i);
      return { url: a.url, container: a.container || "mp4", kbps: m ? Number(m[1]) : 0 };
    });
  if (!list.length) return null;
  const rank = (a) => (isMp4Container(a.container) ? 1 : 0);
  const under = list.filter((a) => a.kbps > 0 && a.kbps <= 160);
  const pool = under.length ? under : list;
  pool.sort((a, b) => (rank(b) - rank(a)) || (b.kbps - a.kbps));
  return { url: pool[0].url, mime: audioMimeFor(pool[0].container) };
}

// getYouTube の結果から、ショートの再生に使う1本を選ぶ。
//   1. 音声入りの統合ストリーム (container === '統合')
//   2. 映像のみのストリーム (1080p以下の mp4 を優先 → 1080p以下のもの → それ以外)
//      + 音声トラックを別に1本 (映像に音声が無いため)
function pickStreams(vd) {
  const streams = (vd && Array.isArray(vd.streamUrls) ? vd.streamUrls : [])
    .filter((s) => s && s.url && !isHls(s));

  // 1. 統合ストリーム
  const combined = streams
    .filter((s) => s.container === "統合")
    .map((s) => ({ s, q: qualityOf(s.name) }))
    .sort((a, b) => (b.q.height - a.q.height) || (b.q.fps - a.q.fps));
  if (combined.length) {
    const best = combined.find((x) => x.q.height > 0 && x.q.height <= 1080) || combined[0];
    return {
      streamUrl: best.s.url,
      streamMime: "video/mp4",
      combined: true,
      audioUrl: "",
      audioMime: "",
    };
  }

  // 2. 映像のみ
  const videos = streams
    .map((s) => ({ s, q: qualityOf(s.name), mp4: isMp4Container(s.container) ? 1 : 0 }))
    .filter((x) => x !== null);
  if (!videos.length) return null;
  const score = (x) => (x.mp4 ? 100000 : 0) + (x.q.height || 0) * 10 + Math.min(x.q.fps || 0, 60);
  const under = videos.filter((x) => x.q.height > 0 && x.q.height <= 1080);
  const pool = under.length ? under : videos;
  pool.sort((a, b) => score(b) - score(a));
  const picked = pool[0];
  const audio = pickAudio(vd && vd.audioUrls);
  return {
    streamUrl: picked.s.url,
    streamMime: videoMimeFor(picked.s.container),
    combined: false,
    audioUrl: audio ? audio.url : "",
    audioMime: audio ? audio.mime : "",
  };
}

function embedUrlFor(videoId) {
  const q = new URLSearchParams({
    autoplay: "1",
    mute: "1",
    controls: "0",
    loop: "1",
    playlist: videoId,
    playsinline: "1",
    rel: "0",
    iv_load_policy: "3",
    modestbranding: "1",
    fs: "0",
    enablejsapi: "1",
  });
  return "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(videoId) + "?" + q.toString();
}

function parseDurationSec(text) {
  const parts = String(text || "").split(":").map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

// 1本分の情報とストリームを並行して取りに行く。
// serverApis: 試すサーバー名の優先順 (playback-prefs の order)。省略時は invidious。
async function getShort(videoId, serverApis) {
  const hit = cacheGet(videoId);
  if (hit) return hit;

  const order = (Array.isArray(serverApis) ? serverApis : []).filter((s) => typeof s === "string" && s);
  const apis = order.length ? Array.from(new Set([...order, "invidious"])) : ["invidious"];

  const infoPromise = (async () => {
    try {
      return await withTimeout(serverYt.infoGet(videoId), INFO_TIMEOUT_MS, "info");
    } catch (e) {
      return null;
    }
  })();

  const streamPromise = (async () => {
    try {
      return await withTimeout((async () => {
        let lastError = null;
        // 優先サーバーで失敗したら、次のサーバー (最大2つまで / 最後は必ず invidious) を試す
        const tries = apis.slice(0, 2);
        if (!tries.includes("invidious")) tries.push("invidious");
        for (const api of tries) {
          try {
            const vd = await wakamess.getYouTube(videoId, api);
            const picked = pickStreams(vd);
            if (picked) return picked;
            lastError = new Error("no playable stream");
          } catch (e) {
            lastError = e;
          }
        }
        throw lastError || new Error("no stream");
      })(), STREAM_TIMEOUT_MS, "stream");
    } catch (e) {
      return null;
    }
  })();

  const [Info, stream] = await Promise.all([infoPromise, streamPromise]);

  let title = "";
  let channel = null;
  let views = "";
  let published = "";
  let duration = "";
  let likeCount = "";
  if (Info) {
    try {
      const channels = serverYt.extractChannels(Info) || [];
      channel = channels[0] || null;
    } catch (e) { /* チャンネルが取れなくても続ける */ }
    title = Info.primary_info?.title?.text || "";
    views = Info.primary_info?.view_count?.view_count?.text || "";
    published = Info.primary_info?.published?.text || "";
    duration = Info.primary_info?.duration?.text || "";
    likeCount = Info.primary_info?.menu?.top_level_buttons?.short_like_count
      || Info.primary_info?.menu?.top_level_buttons?.like_count
      || Info.basic_info?.like_count
      || "";
    likeCount = String(likeCount);
  }

  const data = {
    id: videoId,
    title,
    channel: channel ? {
      id: channel.id || "",
      name: channel.name || "",
      icon: channel.icon || "",
      subsc: channel.subsc || "",
    } : null,
    views,
    published,
    duration,
    durationSec: parseDurationSec(duration),
    likeCount,
    streamUrl: stream ? stream.streamUrl : "",
    streamMime: stream ? stream.streamMime : "",
    combined: stream ? !!stream.combined : false,
    audioUrl: stream ? stream.audioUrl : "",
    audioMime: stream ? stream.audioMime : "",
    embedUrl: embedUrlFor(videoId),
  };

  const complete = !!(Info && stream);
  cacheSet(videoId, data, complete ? CACHE_TTL_MS : CACHE_PARTIAL_TTL_MS);
  return data;
}

module.exports = { getShort, pickStreams, embedUrlFor, parseDurationSec };
