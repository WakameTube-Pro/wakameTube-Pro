// ─────────────────────────────────────────────────────────────
// ニコニコ動画 パネル (/other/nico)
//
// ・検索      : nvapi.nicovideo.jp/v2/search/video (キーワード / タグ)
// ・ランキング: nvapi.nicovideo.jp/v1/ranking/genre/<genre>
// ・動画詳細  : ext.nicovideo.jp/api/getthumbinfo/<id> (XML)
// ・再生      : 公式埋め込みプレイヤー https://embed.nicovideo.jp/watch/<id>
//               (iframe 内の再生ボタンを押すと再生が始まる)
//
// 公式の非公開 API をブラウザから直接叩くと CORS で止まるため、
// ここで代わりに取得して必要な項目だけに整えて返す。
// すべてログイン必須 (server.js 側で認証済み)。
// ─────────────────────────────────────────────────────────────
"use strict";

const wrap = require("../../server/async-handler.js");
const express = require("express");
const router = express.Router();

const BASE = "/other/nico";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// nvapi を叩くときに必要なヘッダー (実測でこれが無いと 400/403 になる)
const NVAPI_HEADERS = {
  "X-Frontend-Id": "6",
  "X-Frontend-Version": "0",
  "X-Niconico-Language": "ja-jp",
  "Origin": "https://www.nicovideo.jp",
  "Referer": "https://www.nicovideo.jp/",
  "Accept": "application/json",
  "User-Agent": UA
};

const VIDEO_ID_RE = /^(sm|so|nm|lv|ax|za)\d{1,12}$/;
const SEARCH_SORTS = new Set(["viewCount", "registeredAt", "commentCount", "mylistCount", "likeCount", "duration", "lastCommentTime"]);
const RANKING_GENRES = ["all", "game", "anime", "entertainment", "dance", "animal", "animals", "cooking", "sports", "other"];
const RANKING_TERMS = ["24h", "hour", "week", "month"];

// ── メモリキャッシュ ────────────────────────────────────────
// 同じ検索・ランキングを何度も nvapi に取りに行かないようにする。
// サーバーレスではインスタンスごとに消えるが、それでも連続アクセスには効く。
const cache = new Map();
const MAX_CACHE = 150;

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expires) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(key, value, ttlMs) {
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expires: Date.now() + ttlMs });
  return value;
}

// ── ユーティリティ ──────────────────────────────────────────
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function str(v, max = 500) {
  return String(v == null ? "" : v).slice(0, max);
}

function parsePage(raw) {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, 50); // 深すぎるページは nvapi 側も重いので 50 まで
}

// 動画IDは外部URLやiframeのsrcにそのまま入るので、英数字の決まった形だけ通す
function isValidVideoId(id) {
  return typeof id === "string" && VIDEO_ID_RE.test(id);
}

// ニコニコのサムネイルCDNなどは http(s) のURLだけを通す (javascript: などを弾く)
function safeHttpUrl(u) {
  const s = str(u, 1000);
  return /^https?:\/\//i.test(s) ? s : "";
}

function normalizeItem(it) {
  if (!it || typeof it !== "object") return null;
  const id = str(it.id, 32);
  if (!id) return null;
  const count = it.count || {};
  const th = it.thumbnail || {};
  const owner = it.owner || {};
  const tags = Array.isArray(it.tags)
    ? it.tags.map((t) => (typeof t === "string" ? t : (t && (t.name || t.tag)) || "")).filter(Boolean).slice(0, 20)
    : [];
  const duration = it.duration != null && Number.isFinite(Number(it.duration)) ? Number(it.duration) : null;

  return {
    id,
    title: str(it.title, 200) || "(無題)",
    thumbnail: safeHttpUrl(th.largeUrl || th.middleUrl || th.listingUrl || th.url || th.nHdUrl),
    thumbFallback: safeHttpUrl(th.middleUrl || th.url || th.listingUrl),
    duration,
    registeredAt: str(it.registeredAt, 40),
    views: num(count.view),
    comments: num(count.comment),
    mylists: num(count.mylist),
    likes: num(count.like),
    ownerName: str(owner.name, 80),
    ownerId: str(owner.id, 40),
    ownerIcon: safeHttpUrl(owner.iconUrl),
    description: str(it.shortDescription, 300),
    tags,
    contentType: str(it.contentType, 20),
    isChannelVideo: !!it.isChannelVideo
  };
}

async function fetchJson(url, headers, timeoutMs = 10000) {
  const r = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
    redirect: "follow"
  });
  if (!r.ok) {
    throw Object.assign(new Error("upstream HTTP " + r.status), { status: 502, upstreamStatus: r.status });
  }
  return r.json();
}

// XMLの文字参照を戻す (&amp; だけでなく &#123; / &#x1F600; も来る)
function decodeXml(s) {
  return String(s == null ? "" : s)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => {
      try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return ""; }
    })
    .replace(/&#(\d+);/g, (_, d) => {
      try { return String.fromCodePoint(parseInt(d, 10)); } catch (e) { return ""; }
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function xmlTag(xml, name) {
  const m = new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">").exec(xml);
  return m ? decodeXml(m[1].trim()) : "";
}

// "1:39" のような長さ表記を秒に直す ("1:02:03" にも対応)
function parseLength(text) {
  const parts = String(text || "").split(":").map((x) => Math.floor(Number(x)));
  if (!parts.length || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function parseThumbInfoXml(xml) {
  if (!/<nicovideo_thumb_response[^>]*status="ok"/.test(xml)) return null;
  const lengthText = xmlTag(xml, "length");
  const tags = [];
  const tagRe = /<tag(?:\s[^>]*)?>([\s\S]*?)<\/tag>/g;
  let m;
  while ((m = tagRe.exec(xml)) && tags.length < 30) {
    const t = decodeXml(m[1].trim());
    if (t) tags.push(t);
  }
  const videoId = xmlTag(xml, "video_id");
  if (!isValidVideoId(videoId)) return null;

  return {
    id: videoId,
    title: xmlTag(xml, "title") || "(無題)",
    description: xmlTag(xml, "description").slice(0, 5000),
    thumbnail: safeHttpUrl(xmlTag(xml, "thumbnail_url")),
    duration: parseLength(lengthText),
    length: lengthText,
    publishedAt: xmlTag(xml, "first_retrieve"),
    views: num(xmlTag(xml, "view_counter")),
    comments: num(xmlTag(xml, "comment_num")),
    mylists: num(xmlTag(xml, "mylist_counter")),
    likes: null, // getthumbinfo にはいいね数が無い
    tags,
    genre: xmlTag(xml, "genre"),
    ownerName: xmlTag(xml, "user_nickname") || xmlTag(xml, "owner_nickname"),
    ownerId: xmlTag(xml, "user_id") || xmlTag(xml, "owner_id"),
    ownerIcon: safeHttpUrl(xmlTag(xml, "user_icon_url")),
    embeddable: xmlTag(xml, "embeddable") !== "0",
    watchUrl: "https://www.nicovideo.jp/watch/" + videoId,
    embedUrl: "https://embed.nicovideo.jp/watch/" + videoId
  };
}

// ── ルート ──────────────────────────────────────────────────
router.get("/", (req, res) => {
  res.set("Cache-Control", "private, max-age=60");
  res.render("other/nico/home", { base: BASE });
});

// 検索: GET /other/nico/api/search?q=...&mode=keyword|tag&sort=...&order=desc|asc&page=1
router.get("/api/search", wrap(async (req, res) => {
  res.set("Cache-Control", "private, max-age=60");
  try {
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    const mode = req.query.mode === "tag" ? "tag" : "keyword";
    const sort = SEARCH_SORTS.has(req.query.sort) ? req.query.sort : "viewCount";
    const order = req.query.order === "asc" ? "asc" : "desc";
    const page = parsePage(req.query.page);
    if (!q) {
      res.set("Cache-Control", "no-store");
      return res.status(400).json({ error: "検索語を入力してください" });
    }

    const key = ["search", mode, q, sort, order, page].join("|");
    const hit = cacheGet(key);
    if (hit) return res.json(hit);

    const params = new URLSearchParams();
    params.set(mode === "tag" ? "tag" : "keyword", q);
    params.set("sortKey", sort);
    params.set("sortOrder", order);
    params.set("limit", "25");
    params.set("page", String(page));

    const json = await fetchJson("https://nvapi.nicovideo.jp/v2/search/video?" + params.toString(), NVAPI_HEADERS);
    const data = json && json.data;
    if (!data || !Array.isArray(data.items)) throw new Error("検索結果の形式が想定と違います");

    const payload = {
      ok: true,
      query: q,
      mode,
      sort,
      order,
      page,
      limit: 25,
      totalCount: num(data.totalCount),
      hasNext: !!data.hasNext,
      items: data.items.map(normalizeItem).filter(Boolean)
    };
    cacheSet(key, payload, 2 * 60 * 1000);
    return res.json(payload);
  } catch (err) {
    console.error("[nico/search]", err && err.message);
    res.set("Cache-Control", "no-store");
    return res.status(502).json({ error: "ニコニコ動画の検索に失敗しました。時間をおいて試してください。" });
  }
}));

// ランキング: GET /other/nico/api/ranking?genre=all&term=24h
router.get("/api/ranking", wrap(async (req, res) => {
  res.set("Cache-Control", "private, max-age=300");
  try {
    const genre = RANKING_GENRES.includes(req.query.genre) ? req.query.genre : "all";
    const term = RANKING_TERMS.includes(req.query.term) ? req.query.term : "24h";
    const key = ["ranking", genre, term].join("|");
    const hit = cacheGet(key);
    if (hit) return res.json(hit);

    const url = "https://nvapi.nicovideo.jp/v1/ranking/genre/" + encodeURIComponent(genre) + "?term=" + encodeURIComponent(term);
    const json = await fetchJson(url, NVAPI_HEADERS, 12000);
    const data = json && json.data;
    if (!data || !Array.isArray(data.items)) throw new Error("ランキングの形式が想定と違います");

    const payload = {
      ok: true,
      genre,
      term,
      hasNext: !!data.hasNext,
      items: data.items.map(normalizeItem).filter(Boolean)
    };
    cacheSet(key, payload, 5 * 60 * 1000);
    return res.json(payload);
  } catch (err) {
    console.error("[nico/ranking]", err && err.message);
    res.set("Cache-Control", "no-store");
    return res.status(502).json({ error: "ニコニコ動画のランキングを取得できませんでした。" });
  }
}));

// 動画詳細: GET /other/nico/api/video/:id
router.get("/api/video/:id", wrap(async (req, res) => {
  res.set("Cache-Control", "private, max-age=300");
  const id = req.params.id;
  if (!isValidVideoId(id)) {
    res.set("Cache-Control", "no-store");
    return res.status(400).json({ error: "動画IDの形式が正しくありません" });
  }

  try {
    const key = "video|" + id;
    const hit = cacheGet(key);
    if (hit) return res.json(hit);

    const r = await fetch("https://ext.nicovideo.jp/api/getthumbinfo/" + id, {
      headers: { "User-Agent": UA, "Accept": "application/xml, text/xml, */*" },
      signal: AbortSignal.timeout(10000)
    });
    if (!r.ok) throw new Error("getthumbinfo HTTP " + r.status);
    const xml = await r.text();
    const video = parseThumbInfoXml(xml);
    if (!video) {
      // 削除・非公開・存在しないIDなど
      res.set("Cache-Control", "no-store");
      return res.status(404).json({ error: "動画が見つかりませんでした（削除されたか非公開の可能性があります）" });
    }

    const payload = { ok: true, video };
    cacheSet(key, payload, 5 * 60 * 1000);
    return res.json(payload);
  } catch (err) {
    console.error("[nico/video]", id, err && err.message);
    res.set("Cache-Control", "no-store");
    return res.status(502).json({ error: "動画情報を取得できませんでした。時間をおいて試してください。" });
  }
}));

// 動画配信URL(ニコニコ公式以外の代替再生方法)
// サーバー側でニコニコの access-rights/hls API を叩き、HLS マニフェストURL (contentUrl) を取得して返す。
// このURLはニコニコが発行する一時的な署名付きURL(24時間有効)で、ブラウザ側で <video> / hls.js で再生を試みられる。
// ニコニコ側の制限により、環境によっては直接アクセスできない場合がある。
router.get("/api/video-file/:id", wrap(async (req, res) => {
  res.set("Cache-Control", "private, max-age=60");
  const id = req.params.id;
  if (!isValidVideoId(id)) {
    res.set("Cache-Control", "no-store");
    return res.status(400).json({ error: "動画IDの形式が正しくありません" });
  }

  try {
    const key = "videofile|" + id;
    const hit = cacheGet(key);
    if (hit) return res.json(hit);

    // 1. watchページHTMLから server-response を解析して accessRightKey 等を取得
    const watchR = await fetch("https://www.nicovideo.jp/watch/" + id, {
      headers: {
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml",
        "Referer": "https://www.nicovideo.jp/",
        "Accept-Language": "ja,en-US;q=0.9,en;q=0.8"
      },
      signal: AbortSignal.timeout(15000)
    });
    if (!watchR.ok) throw new Error("watchページ取得失敗 HTTP " + watchR.status);
    const watchHtml = await watchR.text();
    const m = watchHtml.match(/<meta[^>]+name="server-response"\s+content="([\s\S]*?)"/i);
    if (!m) throw new Error("server-response メタタグが見つかりませんでした");

    function decodeHTMLEntities(s) {
      return String(s)
        .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
        .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&")
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
        .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
    }
    const j = JSON.parse(decodeHTMLEntities(m[1]));
    const data = j.data.response.$watchV4.data;
    const media = data.media || {};
    const videoInfo = data.video || {};
    const client = data.client || {};
    const accessRightKey = media.accessRightKey;
    const watchId = videoInfo.id;
    const watchTrackId = client.watchTrackId || "";
    const videos = (media.contents && media.contents.videos) || [];
    const audios = (media.contents && media.contents.audios) || [];
    const availV = videos.filter(v => v.isAvailable).map(v => v.id);
    const availA = audios.filter(a => a.isAvailable).map(a => a.id);
    const outputs = availV.flatMap(v => availA.map(a => [v, a]));

    if (!accessRightKey || !watchId || outputs.length === 0) {
      throw new Error("動画配信に必要な情報が取得できませんでした");
    }

    // 2. access-rights/hls API で contentUrl (HLS マニフェストURL) を取得
    const nvH = {
      "X-Frontend-Id": "6",
      "X-Frontend-Version": "0",
      "X-Niconico-Language": "ja-jp",
      "X-Request-With": "https://www.nicovideo.jp",
      "X-Access-Right-Key": accessRightKey,
      "Accept": "application/json",
      "Content-Type": "application/json",
      "Referer": "https://www.nicovideo.jp/watch/" + id,
      "Origin": "https://www.nicovideo.jp",
      "User-Agent": UA
    };
    const body = { outputs };
    const rr = await fetch("https://nvapi.nicovideo.jp/v1/watch/" + watchId + "/access-rights/hls?actionTrackId=" + encodeURIComponent(watchTrackId), {
      method: "POST",
      headers: nvH,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000)
    });
    if (!rr.ok) throw new Error("access-rights/hls HTTP " + rr.status);
    const tt = await rr.json();
    if (!tt.data || !tt.data.contentUrl) throw new Error("contentUrl の取得に失敗しました");

    const payload = {
      ok: true,
      id: watchId,
      contentUrl: tt.data.contentUrl,
      expireTime: tt.data.expireTime || null,
      createTime: tt.data.createTime || null,
      note: "ニコニコが発行する一時的なHLSマニフェストURLです。ブラウザ環境によっては直接アクセスできない場合があります。"
    };
    cacheSet(key, payload, 2 * 60 * 1000);
    return res.json(payload);
  } catch (err) {
    console.error("[nico/video-file]", id, err && err.message);
    res.set("Cache-Control", "no-store");
    return res.status(502).json({ error: "動画配信URLの取得に失敗しました。" });
  }
}));

module.exports = router;
