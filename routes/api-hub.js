"use strict";

// ============================================================
// 外部APIハブ (/api/...)
// ------------------------------------------------------------
// わかめtube NEXT から使える、APIキー不要の無料APIをまとめたルーター。
// すべてサーバー側で固定のURLにだけ問い合わせる(利用者からURLは受け取らない)。
// パラメータは許可した形・長さに整えてから encodeURIComponent して渡す。
// 応答はメモリに短時間キャッシュし、上位でログイン必須(server.js)になっている。
//
//   GET /api                         … 使えるAPIの一覧
//   GET /api/health                  … このサーバーの簡易ヘルスチェック＋利用状況
//   GET /api/weather?lat=&lon=       … Open-Meteo 天気予報
//   GET /api/geo?q=                  … Open-Meteo 地名検索
//   GET /api/tv/search?q=            … TVmaze 番組検索
//   GET /api/tv/shows/:id            … TVmaze 番組詳細(キャスト付き)
//   GET /api/tv/schedule?country=JP  … TVmaze 放送予定
//   GET /api/radio/search?q=&limit=  … Radio Browser ラジオ局検索
//   GET /api/radio/top?limit=        … Radio Browser 人気局
//   GET /api/news?limit=             … Hacker News トップニュース
//   GET /api/wiki/search?q=          … Wikipedia(日本語) 記事検索
//   GET /api/wiki/summary?title=     … Wikipedia(日本語) 記事要約
//   GET /api/trivia?amount=&category=&difficulty= … Open Trivia DB クイズ
//   GET /api/anime/search?q=         … Jikan (MyAnimeList) アニメ検索
//   GET /api/anime/season?year=&season= … Jikan 季節アニメ
//   GET /api/words?q=&mode=          … Datamuse 類語・連想語
//   GET /api/rates?base=JPY          … 為替レート (open.er-api.com)
// ============================================================

const express = require("express");
const router = express.Router();
const metrics = require("../server/metrics.js");
const xFx = require("../server/x-fx.js");

const UA = process.env.API_HUB_USER_AGENT || "wakameTube-Pro/1.9 (+https://github.com/wakame02/wkt)";
const MAX_BODY = 1024 * 1024; // 上流から読む最大バイト数
const CACHE_MAX = 150;        // キャッシュするURLの上限
const cache = new Map();      // url -> { at, ttl, data }

// ---- 小さな道具 ----
function clampInt(value, def, min, max) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(Math.max(n, min), max);
}

function cleanText(value, max) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";
}

function bad(res, message) {
  return res.status(400).json({ ok: false, error: message });
}

async function fetchJson(url, { ttl = 60, timeout = 8000, headers = {} } = {}) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.data;

  const r = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json", ...headers },
    signal: AbortSignal.timeout(timeout),
    redirect: "error",
  });
  if (!r.ok) throw new Error(`upstream HTTP ${r.status}`);

  const len = Number(r.headers.get("content-length") || 0);
  if (len > MAX_BODY) throw new Error("upstream response too large");
  const text = await r.text();
  if (text.length > MAX_BODY) throw new Error("upstream response too large");
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error("upstream returned non-JSON"); }

  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(url, { at: Date.now(), ttl, data });
  return data;
}

// AniList (GraphQL, POST)。Jikan(MyAnimeList) が応答しない環境でも動くよう、アニメは AniList を先に使う。
async function fetchAniList(query, variables, ttl = 6 * 3600) {
  const key = "anilist:" + JSON.stringify(variables).slice(0, 200);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.data;

  const r = await fetch("https://graphql.anilist.co", {
    method: "POST",
    headers: { "User-Agent": UA, Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!r.ok) throw new Error(`upstream HTTP ${r.status}`);
  const len = Number(r.headers.get("content-length") || 0);
  if (len > MAX_BODY) throw new Error("upstream response too large");
  const text = await r.text();
  if (text.length > MAX_BODY) throw new Error("upstream response too large");
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error("upstream returned non-JSON"); }
  if (data && Array.isArray(data.errors) && data.errors.length) throw new Error("upstream GraphQL error");

  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), ttl, data });
  return data;
}

// ルートの共通ラッパー: 例外を 502 に変換する
function handle(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      console.error("[api-hub]", req.method, req.originalUrl, "-", e.message || e);
      if (!res.headersSent) {
        res.status(502).json({ ok: false, error: "外部APIから取得できませんでした。時間をおいて試してください。" });
      }
    }
  };
}

function reply(res, data, maxAge = 60) {
  res.set("Cache-Control", `private, max-age=${maxAge}`);
  res.json(data);
}

// ---- 一覧 ----
const CATALOG = [
  { path: "/api/health", name: "ヘルスチェック", desc: "このサーバーの状態と利用状況(機種別の使用率など)を返します。" },
  { path: "/api/weather?lat=35.68&lon=139.77", name: "天気予報 (Open-Meteo)", desc: "緯度・経度から現在の天気と数日分の予報を返します。" },
  { path: "/api/geo?q=Tokyo", name: "地名検索 (Open-Meteo)", desc: "地名から緯度・経度を検索します(ローマ字の地名がよく見つかります。例: Tokyo, Osaka, London)。" },
  { path: "/api/tv/search?q=anime", name: "TV番組検索 (TVmaze)", desc: "TVmaze の番組データベースを検索します。" },
  { path: "/api/tv/shows/1", name: "TV番組詳細 (TVmaze)", desc: "番組の詳細とキャストを返します。" },
  { path: "/api/tv/schedule?country=JP", name: "TV放送予定 (TVmaze)", desc: "指定した国の放送予定を返します。" },
  { path: "/api/radio/search?q=jazz", name: "ラジオ局検索 (Radio Browser)", desc: "世界のインターネットラジオ局を検索します。" },
  { path: "/api/radio/top", name: "人気ラジオ局 (Radio Browser)", desc: "投票数の多いラジオ局を返します。" },
  { path: "/api/news", name: "テクノロジーニュース (Hacker News)", desc: "Hacker News のトップ記事を返します。" },
  { path: "/api/wiki/search?q=猫", name: "Wikipedia 検索 (日本語版)", desc: "日本語版 Wikipedia の記事を検索します。" },
  { path: "/api/wiki/summary?title=猫", name: "Wikipedia 要約 (日本語版)", desc: "記事の要約を返します。" },
  { path: "/api/trivia", name: "クイズ (Open Trivia DB)", desc: "4択クイズを取得します。category / difficulty を指定できます。" },
  { path: "/api/anime/search?q=naruto", name: "アニメ検索 (AniList)", desc: "AniList のアニメデータベースから検索します(予備として Jikan/MyAnimeList も使用)。" },
  { path: "/api/anime/season?year=2026&season=winter", name: "季節アニメ (AniList)", desc: "指定した年の季節アニメを人気順で返します(予備として Jikan/MyAnimeList も使用)。" },
  { path: "/api/words?q=happy", name: "類語・連想語 (Datamuse)", desc: "英単語の類語・韻を踏む語などを返します。" },
  { path: "/api/rates?base=JPY", name: "為替レート (open.er-api.com)", desc: "指定した通貨を基準にした為替レートを返します。" },
  { path: "/api/youtube-fallback/videos/:id", name: "YouTube 動画詳細 (フォールバック)", desc: "Invidious 系すべて失敗時の最終手段。動画詳細・関連動画・コメントを返します。" },
  { path: "/api/youtube-fallback/shorts/:id", name: "YouTube ショート詳細 (フォールバック)", desc: "ショート動画詳細と次の動画3本を返します。" },
  { path: "/api/youtube-fallback/search?q=wakame", name: "YouTube 検索 (フォールバック)", desc: "動画・ショート・再生リストを検索します。" },
  { path: "/api/youtube-fallback/channels/:id", name: "YouTube チャンネル (フォールバック)", desc: "チャンネル情報とタブ切替（動画/ショート/再生リスト/ホーム）を返します。" },
  { path: "/api/youtube-fallback/trending?type=default", name: "YouTube 急上昇 (フォールバック)", desc: "急上昇動画を返します(type: default/music/gaming)。" },
  { path: "/api/x/search?q=wakame&pages=3", name: "X検索 (Yahoo!リアルタイム)", desc: "X(旧Twitter)の投稿をキーワードや id:ユーザー名 で検索します。pages=1〜5(1ページ40件・最大200件)、mtype=image|video、sort=hot、since/until(YYYY-MM-DD)、start(続き位置)に対応。total・nextStart・hasMore付き。" },
  { path: "/api/x/user/peanuts0309", name: "Xユーザー投稿 (Yahoo!リアルタイム)", desc: "指定したXユーザー(@を除くユーザー名)の投稿を取得します。pages=1〜5(最大200件)、start指定で続きを取得できます。" },
  { path: "/api/x/best?q=wakame", name: "Xベストポスト (Yahoo!リアルタイム)", desc: "検索語で一番注目されている投稿1件をbestで返します。" },
  { path: "/api/x/tweet/:id", name: "Xツイート詳細 (Yahoo!リアルタイム + FxTwitter)", desc: "ツイートIDで該当投稿(tweet)と返信(replies)を返します。Yahoo!リアルタイム検索に無い投稿や返信が無い投稿はFxTwitterで補完し、動画の直リンク等をfxに返します。" },
  { path: "/api/x/thread/:id", name: "Xスレッド・返信 (FxTwitter)", desc: "ツイートIDから本体(tweet)・スレッドの続き(thread)・返信(replies)をまとめて取得します。Yahooに無い投稿もOK。" },
  { path: "/api/x/trends", name: "Xトレンド (Yahoo!リアルタイム)", desc: "Yahoo!リアルタイム検索のピックアップランキング(トレンド)を返します。" },
  { path: "/api/youtube/shorts/:id", name: "YouTube Shorts 詳細", desc: "ショート動画詳細と次の動画を返します。" },
  { path: "/api/twitch/search?q=wakame", name: "Twitch 検索", desc: "Twitch のチャンネル・ライブを検索します。" },
  { path: "/api/twitch/categories", name: "Twitch カテゴリ", desc: "Twitch のゲームカテゴリ一覧を返します。" },
  { path: "/api/twitch/channel/:login", name: "Twitch チャンネル", desc: "Twitch チャンネル情報を返します。" },
  { path: "/api/twitch/streams", name: "Twitch ライブ配信", desc: "Twitch のライブ配信一覧を返します。" },
];

router.get("/", (req, res) => {
  res.set("Cache-Control", "private, max-age=300");
  res.json({ ok: true, apis: CATALOG });
});

// ---- ヘルスチェック / 利用状況 ----
router.get("/health", (req, res) => {
  const s = metrics.snapshot();
  res.set("Cache-Control", "private, no-store");
  res.json({
    ok: true,
    status: "ok",
    now: s.now,
    startedAt: s.startedAt,
    uptimeSec: s.uptimeSec,
    requests: s.requests,
    activity: { lastMinute: s.activity.lastMinute, lastHour: s.activity.lastHour },
    devices: s.devices,
    browsers: s.browsers,
    os: s.os,
    node: process.version,
  });
});

// ---- 天気 (Open-Meteo) ----
router.get("/weather", handle(async (req, res) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return bad(res, "lat(-90〜90) と lon(-180〜180) を数値で指定してください。");
  }
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}`
    + "&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m"
    + "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max"
    + "&timezone=auto&forecast_days=5";
  const d = await fetchJson(url, { ttl: 10 * 60 });
  reply(res, {
    ok: true,
    timezone: d.timezone,
    current: d.current,
    current_units: d.current_units,
    daily: d.daily,
    daily_units: d.daily_units,
  }, 300);
}));

// ---- 地名検索 (Open-Meteo Geocoding) ----
router.get("/geo", handle(async (req, res) => {
  const q = cleanText(req.query.q, 80);
  if (!q) return bad(res, "q(地名)を指定してください。");
  const d = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=ja&format=json`, { ttl: 24 * 3600 });
  reply(res, {
    ok: true,
    results: (Array.isArray(d.results) ? d.results : []).map((r) => ({
      name: r.name, country: r.country, admin1: r.admin1, latitude: r.latitude, longitude: r.longitude, timezone: r.timezone, population: r.population,
    })),
  }, 3600);
}));

// ---- TVmaze ----
router.get("/tv/search", handle(async (req, res) => {
  const q = cleanText(req.query.q, 80);
  if (!q) return bad(res, "q(番組名)を指定してください。");
  const d = await fetchJson(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`, { ttl: 6 * 3600 });
  const results = (Array.isArray(d) ? d : []).slice(0, 24).map((hit) => {
    const s = hit.show || {};
    return {
      id: s.id, name: s.name, url: s.url, language: s.language, genres: s.genres || [],
      premiered: s.premiered, ended: s.ended, rating: s.rating && s.rating.average,
      image: s.image && (s.image.medium || s.image.original),
      summary: String(s.summary || "").replace(/<[^>]*>/g, "").slice(0, 400),
    };
  });
  reply(res, { ok: true, results }, 600);
}));

router.get("/tv/shows/:id", handle(async (req, res) => {
  const id = String(req.params.id);
  if (!/^\d{1,10}$/.test(id)) return bad(res, "番組IDが正しくありません。");
  const s = await fetchJson(`https://api.tvmaze.com/shows/${id}?embed[]=cast&embed[]=episodes`, { ttl: 12 * 3600 });
  reply(res, {
    ok: true,
    show: {
      id: s.id, name: s.name, url: s.url, language: s.language, genres: s.genres || [],
      premiered: s.premiered, ended: s.ended, runtime: s.runtime, status: s.status,
      rating: s.rating && s.rating.average, network: s.network && s.network.name,
      image: s.image && (s.image.medium || s.image.original),
      summary: String(s.summary || "").replace(/<[^>]*>/g, "").slice(0, 800),
      cast: (((s._embedded || {}).cast) || []).slice(0, 12).map((c) => ({
        name: c.person && c.person.name, character: c.character && c.character.name, image: c.person && c.person.image && c.person.image.medium,
      })),
      episodes: (((s._embedded || {}).episodes) || []).slice(0, 20).map((e) => ({
        season: e.season, number: e.number, name: e.name, airdate: e.airdate,
      })),
    },
  }, 600);
}));

router.get("/tv/schedule", handle(async (req, res) => {
  const country = cleanText(req.query.country, 2).toUpperCase();
  const cc = /^[A-Z]{2}$/.test(country) ? country : "JP";
  const d = await fetchJson(`https://api.tvmaze.com/schedule?country=${cc}`, { ttl: 30 * 60 });
  const items = (Array.isArray(d) ? d : []).slice(0, 40).map((e) => ({
    id: e.id, name: e.name, season: e.season, number: e.number, airdate: e.airdate, airtime: e.airtime, runtime: e.runtime,
    show: e.show && { id: e.show.id, name: e.show.name, image: e.show.image && e.show.image.medium, genres: e.show.genres || [] },
  }));
  reply(res, { ok: true, country: cc, items }, 300);
}));

// ---- Radio Browser ----
router.get("/radio/search", handle(async (req, res) => {
  const q = cleanText(req.query.q, 80);
  if (!q) return bad(res, "q(局名・ジャンルなど)を指定してください。");
  const limit = clampInt(req.query.limit, 20, 1, 50);
  const d = await fetchJson(`https://de1.api.radio-browser.info/json/stations/search?name=${encodeURIComponent(q)}&hidebroken=true&order=votes&reverse=true&limit=${limit}`, { ttl: 30 * 60 });
  const items = (Array.isArray(d) ? d : []).map((s) => ({
    id: s.stationuuid, name: s.name, url: s.url_resolved || s.url, homepage: s.homepage,
    favicon: s.favicon, country: s.country, language: s.language, tags: String(s.tags || "").split(",").filter(Boolean).slice(0, 8),
    codec: s.codec, bitrate: s.bitrate, votes: s.votes,
  }));
  reply(res, { ok: true, items }, 300);
}));

router.get("/radio/top", handle(async (req, res) => {
  const limit = clampInt(req.query.limit, 20, 1, 50);
  const d = await fetchJson(`https://de1.api.radio-browser.info/json/stations/topvote/${limit}?hidebroken=true`, { ttl: 30 * 60 });
  const items = (Array.isArray(d) ? d : []).map((s) => ({
    id: s.stationuuid, name: s.name, url: s.url_resolved || s.url, homepage: s.homepage,
    favicon: s.favicon, country: s.country, language: s.language, tags: String(s.tags || "").split(",").filter(Boolean).slice(0, 8),
    codec: s.codec, bitrate: s.bitrate, votes: s.votes,
  }));
  reply(res, { ok: true, items }, 300);
}));

// ---- Hacker News ----
router.get("/news", handle(async (req, res) => {
  const limit = clampInt(req.query.limit, 12, 1, 20);
  const ids = await fetchJson("https://hacker-news.firebaseio.com/v0/topstories.json", { ttl: 5 * 60 });
  if (!Array.isArray(ids)) throw new Error("unexpected topstories");
  const picked = ids.slice(0, limit).filter((id) => Number.isInteger(id));
  const stories = await Promise.all(picked.map((id) =>
    fetchJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, { ttl: 10 * 60 }).catch(() => null)
  ));
  const items = stories.filter(Boolean).map((s) => ({
    id: s.id, title: s.title, url: s.url || `https://news.ycombinator.com/item?id=${s.id}`,
    score: s.score, by: s.by, comments: s.descendants, time: s.time,
  }));
  reply(res, { ok: true, items }, 120);
}));

// ---- Wikipedia (日本語版 REST) ----
router.get("/wiki/search", handle(async (req, res) => {
  const q = cleanText(req.query.q, 80);
  if (!q) return bad(res, "q(検索語)を指定してください。");
  const limit = clampInt(req.query.limit, 10, 1, 20);
  const d = await fetchJson(`https://ja.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(q)}&limit=${limit}`, { ttl: 6 * 3600 });
  const pages = (d && Array.isArray(d.pages) ? d.pages : []).map((p) => ({
    id: p.id, key: p.key, title: p.title, description: p.description, excerpt: String(p.excerpt || "").replace(/<[^>]*>/g, ""),
    thumbnail: p.thumbnail && p.thumbnail.url,
  }));
  reply(res, { ok: true, pages }, 600);
}));

router.get("/wiki/summary", handle(async (req, res) => {
  const title = cleanText(req.query.title, 100);
  if (!title) return bad(res, "title(記事名)を指定してください。");
  const d = await fetchJson(`https://ja.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`, { ttl: 12 * 3600 });
  reply(res, {
    ok: true,
    title: d.title, description: d.description, extract: d.extract,
    thumbnail: d.thumbnail && d.thumbnail.source,
    url: d.content_urls && d.content_urls.desktop && d.content_urls.desktop.page,
  }, 600);
}));

// ---- Open Trivia DB ----
const TRIVIA_CATEGORIES = new Set([9, 10, 11, 12, 14, 15, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]);
const TRIVIA_DIFFICULTY = new Set(["easy", "medium", "hard"]);

router.get("/trivia", handle(async (req, res) => {
  const amount = clampInt(req.query.amount, 10, 1, 20);
  const category = Number(req.query.category);
  const difficulty = cleanText(req.query.difficulty, 10).toLowerCase();
  let url = `https://opentdb.com/api.php?amount=${amount}&type=multiple&encode=url3986`;
  if (TRIVIA_CATEGORIES.has(category)) url += `&category=${category}`;
  if (TRIVIA_DIFFICULTY.has(difficulty)) url += `&difficulty=${difficulty}`;
  const d = await fetchJson(url, { ttl: 60 });
  const dec = (s) => { try { return decodeURIComponent(String(s)); } catch (e) { return String(s); } };
  const questions = (Array.isArray(d && d.results) ? d.results : []).map((q) => ({
    category: dec(q.category), difficulty: q.difficulty,
    question: dec(q.question), correct: dec(q.correct_answer),
    answers: (q.incorrect_answers || []).map(dec).concat(dec(q.correct_answer)).sort(() => Math.random() - 0.5),
  }));
  reply(res, { ok: questions.length > 0, responseCode: d && d.response_code, questions }, 30);
}));

// ---- アニメ (AniList を優先し、だめなら Jikan / MyAnimeList) ----
const ANILIST_FIELDS = "id siteUrl title { romaji english native } coverImage { large medium } format episodes averageScore status seasonYear description(asHtml: false) genres";
const ANIME_SEARCH_Q = `query ($q: String, $perPage: Int) { Page(page: 1, perPage: $perPage) { media(search: $q, type: ANIME, sort: SEARCH_MATCH, isAdult: false) { ${ANILIST_FIELDS} } } }`;
const ANIME_SEASON_Q = `query ($year: Int, $season: MediaSeason, $perPage: Int) { Page(page: 1, perPage: $perPage) { media(seasonYear: $year, season: $season, type: ANIME, sort: POPULARITY_DESC, isAdult: false) { ${ANILIST_FIELDS} } } }`;
function anilistItems(d, synMax) {
  return ((d && d.data && d.data.Page && d.data.Page.media) || []).map((a) => ({
    id: a.id, title: (a.title && (a.title.english || a.title.romaji || a.title.native)) || "", titleJapanese: a.title && a.title.native,
    url: a.siteUrl, image: a.coverImage && (a.coverImage.large || a.coverImage.medium),
    type: a.format, episodes: a.episodes, score: a.averageScore, status: a.status, year: a.seasonYear,
    synopsis: String(a.description || "").replace(/<[^>]+>/g, "").slice(0, synMax), genres: a.genres || [],
  }));
}

router.get("/anime/search", handle(async (req, res) => {
  const q = cleanText(req.query.q, 80);
  if (!q) return bad(res, "q(アニメ名)を指定してください。");
  const limit = clampInt(req.query.limit, 12, 1, 24);
  try {
    const d = await fetchAniList(ANIME_SEARCH_Q, { q, perPage: limit }, 6 * 3600);
    return reply(res, { ok: true, source: "anilist", items: anilistItems(d, 400) }, 600);
  } catch (e) {
    console.error("[api-hub] anilist search fallback:", e.message || e);
  }
  // 予備: Jikan (MyAnimeList)
  const d = await fetchJson(`https://api.jikan.moe/v4/anime?q=${encodeURIComponent(q)}&limit=${limit}&sfw=true&order_by=members&sort=desc`, { ttl: 6 * 3600 });
  const items = ((d && d.data) || []).map((a) => ({
    id: a.mal_id, title: a.title, titleJapanese: a.title_japanese, url: a.url,
    image: a.images && a.images.jpg && a.images.jpg.image_url,
    type: a.type, episodes: a.episodes, score: a.score, status: a.status, year: a.year,
    synopsis: String(a.synopsis || "").slice(0, 400), genres: (a.genres || []).map((g) => g.name),
  }));
  reply(res, { ok: true, source: "jikan", items }, 600);
}));

const SEASONS = new Set(["winter", "spring", "summer", "fall"]);
const SEASON_ENUM = { winter: "WINTER", spring: "SPRING", summer: "SUMMER", fall: "FALL" };

router.get("/anime/season", handle(async (req, res) => {
  const now = new Date();
  const year = clampInt(req.query.year, now.getFullYear(), 1940, 2100);
  const season = cleanText(req.query.season, 10).toLowerCase();
  const se = SEASONS.has(season) ? season : "winter";
  const limit = clampInt(req.query.limit, 16, 1, 24);
  try {
    const d = await fetchAniList(ANIME_SEASON_Q, { year, season: SEASON_ENUM[se], perPage: limit }, 12 * 3600);
    return reply(res, { ok: true, source: "anilist", year, season: se, items: anilistItems(d, 300) }, 600);
  } catch (e) {
    console.error("[api-hub] anilist season fallback:", e.message || e);
  }
  // 予備: Jikan (MyAnimeList)
  const d = await fetchJson(`https://api.jikan.moe/v4/seasons/${year}/${se}?limit=${limit}&sfw=true`, { ttl: 12 * 3600 });
  const items = ((d && d.data) || []).map((a) => ({
    id: a.mal_id, title: a.title, titleJapanese: a.title_japanese, url: a.url,
    image: a.images && a.images.jpg && a.images.jpg.image_url,
    type: a.type, episodes: a.episodes, score: a.score, synopsis: String(a.synopsis || "").slice(0, 300),
    genres: (a.genres || []).map((g) => g.name),
  }));
  reply(res, { ok: true, source: "jikan", year, season: se, items }, 600);
}));

// ---- Datamuse ----
router.get("/words", handle(async (req, res) => {
  const q = cleanText(req.query.q, 40).replace(/[^A-Za-z' -]/g, "");
  if (!q) return bad(res, "q(英単語)を指定してください。");
  const mode = cleanText(req.query.mode, 12).toLowerCase();
  // 許可したパラメータ名だけを使う(任意のクエリをDatamuseへ渡さない)
  const key = mode === "syn" ? "rel_syn" : mode === "ant" ? "rel_ant" : mode === "rhy" ? "rel_rhy" : mode === "trg" ? "rel_trg" : "ml";
  const d = await fetchJson(`https://api.datamuse.com/words?${key}=${encodeURIComponent(q)}&max=20&md=dp`, { ttl: 12 * 3600 });
  const items = (Array.isArray(d) ? d : []).map((w) => ({
    word: w.word, score: w.score, partOfSpeech: w.tags && w.tags[0], definition: w.defs && w.defs[0],
  }));
  reply(res, { ok: true, mode: key, items }, 600);
}));

// ---- 為替レート ----
router.get("/rates", handle(async (req, res) => {
  const base = cleanText(req.query.base, 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(base)) return bad(res, "base(通貨コード3文字 例:JPY)を指定してください。");
  const d = await fetchJson(`https://open.er-api.com/v6/latest/${base}`, { ttl: 60 * 60 });
  if (!d || d.result !== "success") throw new Error("rates upstream error");
  const rates = {};
  // 通貨コードは3文字のものだけ、最大200件に絞る
  Object.keys(d.rates || {}).filter((k) => /^[A-Z]{3}$/.test(k)).sort().slice(0, 200).forEach((k) => { rates[k] = d.rates[k]; });
  reply(res, { ok: true, base: d.base_code, updated: d.time_last_update_utc, rates }, 600);
}));

// ---- X (Yahoo!リアルタイム検索) ----
// 日付 (YYYY-MM-DD) だけを許可する。それ以外は空(指定なし)にする
function xCleanDate(v) {
  const s = String(v || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "";
  const d = new Date(s + "T00:00:00Z");
  if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return "";
  return s;
}

// 日付 (YYYY-MM-DD) を、日本時間のその日の始まり / 終わりの UNIX 秒に直す。
function xDateToSec(s, endOfDay) {
  if (!s) return "";
  const ms = Date.parse(s + (endOfDay ? "T23:59:59+09:00" : "T00:00:00+09:00"));
  return Number.isFinite(ms) ? String(Math.floor(ms / 1000)) : "";
}

const X_API = "https://search.yahoo.co.jp/realtime/api/v1";
const X_PAGE_SIZE = 40; // Yahoo!リアルタイム検索の1ページ最大件数 (40を超えると空になる)
const X_MAX_PAGES = 5;  // 1回のAPI呼び出しでまとめて取る最大ページ数 (40 * 5 = 200件)
const X_USER_AGENT = process.env.USER_AGENT || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.198 Safari/537.36";
const X_TREND_TTL = 5 * 60 * 1000;
const X_ID_TTL = 30 * 60 * 1000;
let xEappid = null, xEappidTime = 0, xTrendCache = null;
const xTrendHeaders = { "User-Agent": X_USER_AGENT, "Accept": "application/json", "Accept-Language": "ja", "Referer": "https://search.yahoo.co.jp/" };
// 検索API用のヘッダー (fetchJson が Accept 等とマージする)
const X_HEADERS = { "Referer": "https://search.yahoo.co.jp/realtime/", "Accept-Language": "ja" };

// Yahoo!リアルタイム検索の応答は { timeline: { head: {...}, entry: [...] } } 形式。
// 投稿一覧と総件数を取り出す (以前は d.items を見ていて常に0件になっていた)。
function xTimeline(d) {
  const tl = d && typeof d === "object" ? d.timeline : null;
  const list = tl && Array.isArray(tl.entry) ? tl.entry : [];
  return {
    entries: list.filter((e) => e && e.id),
    total: Number(tl && tl.head && tl.head.totalResultsAvailable) || 0,
  };
}

// 1ページ分(最大40件)を取得する。パラメータは許可した形だけを載せる。
async function xFetchPage(p, { start = 0, mtype = "", hot = false, sinceSec = "", untilSec = "", oldest = "" } = {}) {
  const params = new URLSearchParams();
  params.set("p", p);
  params.set("results", String(X_PAGE_SIZE));
  params.set("start", String(start));
  if (mtype === "image" || mtype === "video") params.set("mtype", mtype);
  if (hot) params.set("md", "h");
  if (sinceSec) params.set("since", sinceSec);
  if (untilSec) params.set("until", untilSec);
  if (oldest) params.set("oldestTweetId", oldest);
  const d = await fetchJson(`${X_API}/pagination?${params.toString()}`, { ttl: 30, headers: X_HEADERS });
  return xTimeline(d);
}

// 複数ページをまとめて取得する (最大 pages ページ = 最大200件)。
// 同じ投稿が重なることがあるのでIDで重複を除き、続きの位置(nextStart)と総件数(total)を返す。
async function xCollect(p, { start = 0, pages = 1, mtype = "", hot = false, sinceSec = "", untilSec = "", oldest = "" } = {}) {
  const results = [];
  const seen = new Set();
  let current = start;
  let total = 0;
  let fetched = 0;
  const limit = Math.min(Math.max(pages, 1), X_MAX_PAGES);
  for (let i = 0; i < limit; i++) {
    const page = await xFetchPage(p, { start: current, mtype, hot, sinceSec, untilSec, oldest });
    fetched++;
    if (page.total) total = page.total;
    let added = 0;
    for (const e of page.entries) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      results.push(e);
      added++;
    }
    current += page.entries.length;
    // 空ページ・重複だけ・40件未満・最後まで到達したらここで終了
    if (!page.entries.length || added === 0 || page.entries.length < X_PAGE_SIZE) break;
    if (total && current >= total) break;
  }
  const hasMore = results.length > 0 && current < total;
  return { results, total, returned: results.length, nextStart: current, hasMore, pagesFetched: fetched };
}

async function xGetEappid(force) {
  if (!force && xEappid && Date.now() - xEappidTime < X_ID_TTL) return xEappid;
  const r = await fetch("https://mhd.yahoo.co.jp/v1/mhdinfo?v=3", { headers: xTrendHeaders, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`mhdinfo HTTP ${r.status}`);
  const j = await r.json();
  if (!j.eappid) throw new Error("mhdinfo に eappid がありません");
  xEappid = j.eappid;
  xEappidTime = Date.now();
  return xEappid;
}

async function xGetTrends() {
  if (xTrendCache && Date.now() - xTrendCache.time < X_TREND_TTL) return xTrendCache.data;
  let lastError;
  for (let i = 0; i < 2; i++) {
    try {
      const id = await xGetEappid(i === 1);
      const r = await fetch(`https://external-datahub-search.yahooapis.jp/v1/hub/pickup_ranking?grant_from=no&.src=ush&eappid=${encodeURIComponent(id)}`, { headers: xTrendHeaders, signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`pickup_ranking HTTP ${r.status}`);
      const rank = (await r.json()).PickUpBurstRanking || {};
      const items = [...new Set((rank.Result || []).map((x) => x.Title).filter(Boolean))];
      const data = { updated: rank.LastUpdateTime || "", items };
      xTrendCache = { time: Date.now(), data };
      return data;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

// 検索 (キーワード / id:ユーザー名)
//   pages=1〜5 (1ページ40件・最大200件)  mtype=image|video  sort=hot
//   since / until (YYYY-MM-DD, 日本時間)  start=続き位置  oldest=ツイートID
router.get("/x/search", handle(async (req, res) => {
  const q = cleanText(req.query.q, 100);
  if (!q) return bad(res, "q(検索語)を指定してください。");
  const start = Math.min(Math.max(parseInt(req.query.start, 10) || 0, 0), 1000);
  const mtype = String(req.query.mtype || "").toLowerCase();
  const sort = String(req.query.sort || "").toLowerCase();
  let since = xCleanDate(req.query.since);
  let until = xCleanDate(req.query.until);
  if (since && until && since > until) { const t = since; since = until; until = t; }
  const sinceSec = xDateToSec(since, false);
  const untilSec = xDateToSec(until, true);
  const oldest = String(req.query.oldest || "").trim();
  const pages = Math.min(Math.max(parseInt(req.query.pages, 10) || 1, 1), X_MAX_PAGES);

  const data = await xCollect(q, {
    start,
    pages,
    mtype: (mtype === "image" || mtype === "video") ? mtype : "",
    hot: sort === "hot",
    sinceSec,
    untilSec,
    oldest: /^\d{1,25}$/.test(oldest) ? oldest : "",
  });
  reply(res, { ok: true, source: "yahoo-realtime", query: q, start, ...data }, 30);
}));

// ユーザー投稿 (@を除いたユーザー名。id:ユーザー名 検索と同じ)
router.get("/x/user/:name", handle(async (req, res) => {
  const name = String(req.params.name || "").replace(/^[@＠]/, "");
  if (!/^[A-Za-z0-9_]{1,15}$/.test(name)) return bad(res, "ユーザー名は英数字とアンダースコア15文字以内で指定してください。");
  const start = Math.min(Math.max(parseInt(req.query.start, 10) || 0, 0), 1000);
  const pages = Math.min(Math.max(parseInt(req.query.pages, 10) || 1, 1), X_MAX_PAGES);
  const data = await xCollect(`id:${name}`, { start, pages });
  reply(res, { ok: true, source: "yahoo-realtime", user: name, query: `id:${name}`, start, ...data }, 30);
}));

// ベストポスト (検索で一番注目されている投稿1件)
router.get("/x/best", handle(async (req, res) => {
  const q = cleanText(req.query.q, 100);
  if (!q) return bad(res, "q(検索語)を指定してください。");
  const d = await fetchJson(`${X_API}/pagination?p=${encodeURIComponent(q)}&results=1&start=0&md=h`, { ttl: 30, headers: X_HEADERS });
  const { entries, total } = xTimeline(d);
  reply(res, { ok: true, source: "yahoo-realtime", query: q, best: entries[0] || null, total }, 30);
}));

// ツイート詳細と返信
// Yahoo!リアルタイム検索の詳細と FxTwitter を同時に取りに行き、取れた方を使う。
// (Yahooに載っていない投稿でも FxTwitter なら本文・画像・動画の直リンクが取れる)
router.get("/x/tweet/:id", handle(async (req, res) => {
  const id = String(req.params.id);
  if (!/^\d{1,25}$/.test(id)) return bad(res, "ツイートIDが正しくありません。");

  const [yRes, fxRes] = await Promise.allSettled([
    fetchJson(`${X_API}/modal?tweetId=${id}&results=${X_PAGE_SIZE}&start=0`, { ttl: 30, headers: X_HEADERS }),
    xFx.getFxConversation(id),
  ]);
  const yahoo = yRes.status === "fulfilled" ? yRes.value : null;
  const conv = fxRes.status === "fulfilled" ? fxRes.value : null;
  if (yRes.status === "rejected") console.error("[api-hub] x/tweet yahoo:", yRes.reason && yRes.reason.message);
  if (fxRes.status === "rejected") console.error("[api-hub] x/tweet fx:", fxRes.reason && fxRes.reason.message);
  const fxTweet = conv && conv.status ? conv.status : null;
  const yData = xTimeline(yahoo);
  const fxExtra = xFx.fxConversationEntries(conv);
  const fxList = [...fxExtra.thread, ...fxExtra.replies];
  const yahooTweet = yahoo && yahoo.bestTweet ? yahoo.bestTweet : null;
  // Yahoo は存在しないIDでも空の {} を返すので、bestTweet か FxTwitter のどちらも無ければ「見つからない」
  if (!yahooTweet && !fxTweet) return res.status(404).json({ ok: false, error: "ツイートが見つかりませんでした。" });
  const tweet = yahooTweet || xFx.fxToEntry(fxTweet);
  // 返信は Yahoo を優先し、Yahoo に返信が無ければ FxTwitter のスレッド+返信を使う
  const replies = yData.entries.length ? yData.entries : fxList;
  const total = yData.entries.length ? yData.total : fxList.length;
  let source = "yahoo-realtime";
  if (!yahooTweet && fxTweet) source = "fxtwitter";
  else if (yahooTweet && !yData.entries.length && fxList.length) source = "yahoo-realtime+fxtwitter";
  reply(res, {
    ok: true,
    source,
    tweetId: id,
    tweet,
    replies,
    total,
    thread: fxExtra.thread, // FxTwitterのスレッド(本体以外)
    fx: fxTweet || null, // FxTwitterの生データ (動画の直リンク・統計など)
    detail: yahoo || null, // Yahoo!リアルタイム検索の生レスポンス
  }, 30);
}));

// スレッド・返信 (FxTwitter の会話API。Yahoo!リアルタイム検索に無い投稿でも取得できる)
router.get("/x/thread/:id", handle(async (req, res) => {
  const id = String(req.params.id);
  if (!/^\d{1,25}$/.test(id)) return bad(res, "ツイートIDが正しくありません。");
  const conv = await xFx.getFxConversation(id);
  if (!conv) return res.status(404).json({ ok: false, error: "スレッドが見つかりませんでした。" });
  const extra = xFx.fxConversationEntries(conv);
  reply(res, {
    ok: true,
    source: "fxtwitter",
    tweetId: id,
    tweet: xFx.fxToEntry(conv.status),
    thread: extra.thread,
    replies: extra.replies,
    threadCount: extra.thread.length,
    replyCount: extra.replies.length,
    cursor: conv.cursor || "",
  }, 60);
}));

// トレンド (Yahoo検索のピックアップランキング)
router.get("/x/trends", handle(async (req, res) => {
  const data = await xGetTrends();
  reply(res, { ok: true, source: "yahoo-realtime", ...data }, 60);
}));

// ---- YouTube フォールバック (yt-api-original 互換) ----
const ytFallback = require("../server/youtube-api-fallback.js");

router.get("/youtube-fallback/videos/:id", handle(async (req, res) => {
  const id = String(req.params.id);
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return bad(res, "動画IDが正しくありません。");
  const result = await ytFallback.getVideoInfo(id);
  reply(res, { ok: true, ...result }, 300);
}));

router.get("/youtube-fallback/shorts/:id", handle(async (req, res) => {
  const id = String(req.params.id);
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return bad(res, "動画IDが正しくありません。");
  const result = await ytFallback.getShortsInfo(id);
  reply(res, { ok: true, ...result }, 300);
}));

router.get("/youtube-fallback/search", handle(async (req, res) => {
  const q = cleanText(req.query.q, 80);
  if (!q) return bad(res, "q(検索キーワード)を指定してください。");
  const limit = clampInt(req.query.limit, 20, 1, 60);
  const result = await ytFallback.searchVideos(q, limit);
  reply(res, { ok: true, ...result }, 300);
}));

router.get("/youtube-fallback/channels/:id", handle(async (req, res) => {
  const id = String(req.params.id);
  const tab = cleanText(req.query.tab, 20) || "videos";
  const result = await ytFallback.getChannelInfo(id, tab);
  reply(res, { ok: true, ...result }, 300);
}));

router.get("/youtube-fallback/trending", handle(async (req, res) => {
  const type = cleanText(req.query.type, 20) || "default";
  const result = await ytFallback.getTrending(type);
  reply(res, { ok: true, ...result }, 300);
}));

// ---- YouTube ショート (専用エンドポイント) ----
router.get("/youtube/shorts/:id", handle(async (req, res) => {
  const id = String(req.params.id);
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return bad(res, "動画IDが正しくありません。");
  const result = await ytFallback.getShortsInfo(id);
  reply(res, { ok: true, ...result }, 300);
}));

// ---- Twitch (GraphQL) ----
const TWITCH_GQL_URL = "https://gql.twitch.tv/gql";
const TWITCH_CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko";
const TWITCH_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:159.0) Gecko/20100101 Firefox/159.0";

let twitchMod = null;
const getTwitchMod = async () => {
  if (!twitchMod) twitchMod = await import("twitch-gql-queries");
  return twitchMod;
}

async function twitchGql(queries) {
  const mod = await getTwitchMod();
  const gqlQueries = queries.map(([queryConst, vars]) => mod.getQuery(queryConst, vars));
  const r = await fetch(TWITCH_GQL_URL, {
    method: "POST",
    headers: {
      "Client-Id": TWITCH_CLIENT_ID,
      "User-Agent": TWITCH_UA,
      "Content-Type": "text/plain;charset=UTF-8",
    },
    body: JSON.stringify(gqlQueries),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`Twitch GQL HTTP ${r.status}`);
  const res = await r.json();
  const results = res.map((item) => {
    if (!item || !item.data) throw new Error((item && item.errors && item.errors[0] && item.errors[0].message) || "データがありません");
    return item.data;
  });
  return results;
}

// Twitch 検索 (チャンネル / ライブ)
router.get("/twitch/search", handle(async (req, res) => {
  const mod = await getTwitchMod();
  const q = cleanText(req.query.q, 100);
  if (!q) return bad(res, "q(検索語)を指定してください。");
  const limit = clampInt(req.query.limit, 20, 1, 60);
  const [data] = await twitchGql([
    [mod.SearchResultsPageSearchResultsQuery, { query: q, options: { targets: null, shouldSkipDiscoveryControl: false }, requestID: "wkt", platform: "web" }]
  ]);
  const s = data.searchFor || {};
  const items = (x) => (x && x.edges ? x.edges.map((e) => e.item) : []);
  const channels = items(s.channels).map((c) => ({
    id: c.id,
    login: c.login,
    displayName: c.displayName,
    profileImageURL: c.profileImageURL,
    viewersCount: c.viewersCount,
  })).slice(0, limit);
  const live = items(s.relatedLiveChannels).map((i) => {
    if (!i || !i.stream || !i.stream.broadcaster) return null;
    return {
      id: i.stream.id,
      title: i.stream.title,
      viewerCount: i.stream.viewersCount,
      startedAt: i.stream.startedAt,
      game: i.stream.game ? { id: i.stream.game.id, name: i.stream.game.displayName, boxArtURL: i.stream.game.boxArtURL } : null,
      broadcaster: {
        id: i.stream.broadcaster.id,
        login: i.stream.broadcaster.login,
        displayName: i.stream.broadcaster.displayName,
        profileImageURL: i.stream.broadcaster.profileImageURL,
      }
    };
  }).filter(Boolean).slice(0, limit);
  reply(res, { ok: true, source: "twitch", query: q, channels, live }, 60);
}));

// Twitch カテゴリ一覧
router.get("/twitch/categories", handle(async (req, res) => {
  const mod = await getTwitchMod();
  const limit = clampInt(req.query.limit, 20, 1, 100);
  const [data] = await twitchGql([
    [mod.BrowsePageAllDirectoriesQuery, { limit, cursor: null, options: { sort: "VIEWER_COUNT", tags: [], requestID: "wkt" } }]
  ]);
  const c = data.directoriesWithTags || {};
  const categories = (c.edges || []).map((e) => {
    const g = e.node || e.item;
    if (!g) return null;
    return {
      id: g.id,
      name: g.displayName,
      slug: g.slug,
      boxArtURL: g.boxArtURL,
      viewerCount: g.viewersCount,
    };
  }).filter(Boolean).slice(0, limit);
  reply(res, { ok: true, source: "twitch", categories }, 60);
}));

// Twitch チャンネル情報
router.get("/twitch/channel/:login", handle(async (req, res) => {
  const mod = await getTwitchMod();
  const login = String(req.params.login);
  if (!/^[a-z0-9_]{3,25}$/.test(login)) return bad(res, "チャンネル名が正しくありません。");
  const [data] = await twitchGql([
    [mod.ChannelShellQuery, { login }]
  ]);
  const c = data.channel || data.userOrError || {};
  reply(res, {
    ok: true,
    source: "twitch",
    channel: {
      id: c.id,
      login: c.login,
      displayName: c.displayName,
      description: c.description,
      profileImageURL: c.profileImageURL,
      bannerImageURL: c.bannerImageURL,
      viewersCount: c.viewersCount,
      broadcasterType: c.broadcasterType,
      createdAt: c.createdAt,
    }
  }, 300);
}));

// Twitch ライブ配信一覧 (人気カテゴリーのライブを取得)
router.get("/twitch/streams", handle(async (req, res) => {
  const mod = await getTwitchMod();
  const limit = clampInt(req.query.limit, 20, 1, 100);
  const [data] = await twitchGql([
    [mod.DirectoryPageGameQuery, { slug: "just-chatting", limit, cursor: null, options: { sort: "VIEWER_COUNT", recommendationsContext: { platform: "web" }, requestID: "wkt", tags: [] }, sortTypeIsRecency: false, imageWidth: 440, includeCostreaming: false }]
  ]);
  const g = data.game || {};
  const st = g.streams || {};
  const edges = st.edges || [];
  const streams = edges.map((e) => {
    const n = e.node;
    return {
      id: n.id,
      title: n.title,
      viewerCount: n.viewerCount,
      startedAt: n.startedAt,
      language: n.language,
      isMature: n.isMature,
      broadcaster: {
        id: n.broadcaster.id,
        login: n.broadcaster.login,
        displayName: n.broadcaster.displayName,
        profileImageURL: n.broadcaster.profileImageURL,
      },
      game: n.game ? {
        id: n.game.id,
        name: n.game.displayName,
        boxArtURL: n.game.boxArtURL,
      } : null,
      previewImageURL: n.previewImageURL,
    };
  }).slice(0, limit);
  reply(res, { ok: true, source: "twitch", category: g.displayName || "Just Chatting", streams }, 30);
}));

// 未定義の /api/... は JSON で 404
router.use((req, res) => {
  res.status(404).json({ ok: false, error: "そのAPIはありません。 /api で一覧を確認できます。" });
});

router.catalog = CATALOG;

module.exports = router;
