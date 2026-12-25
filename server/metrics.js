"use strict";

// ============================================================
// アクセス計測 (メモリ内のみ・IPやCookieは一切保存しない)
// ------------------------------------------------------------
// 稼働状況ページ (/blog/b/stats) に「機種別の使用率」を出すための集計。
//   - 端末の種類 (デスクトップ / スマホ / タブレット / テレビ / ゲーム機 / ボット / その他)
//   - ブラウザ / OS の内訳
//   - リクエスト数・エラー数・平均応答時間
//   - 直近60分の1分ごとのアクセス数 / 24時間の1時間ごとのアクセス数
//   - よく開かれているページ (上位のみ)
// すべてメモリ上だけ。サーバーを再起動すると0に戻る(揮発して問題ない統計)。
// 地図は上限つきで、未知のUser-Agentがいくら来てもメモリが増え続けないようにする。
// ============================================================

const STARTED_AT = Date.now();

// 集計しないファイル (静的ファイルやfavicon。ページの利用状況を知りたいので除外)
const IGNORE_PATH = /^\/(?:js|css|img|images|fonts|favicon\.ico|robots\.txt|site\.webmanifest|manifest\.json|sw\.js)(?:\/|$)/i;

const MAX_PAGES = 80;       // ページ別カウンタの上限
const MAX_PATH_LEN = 120;   // パスの最大長 (長すぎるURLは切る)
const MINUTE_SLOTS = 60;    // 直近60分
const HOUR_SLOTS = 24;      // 直近24時間
const PAGE_LABEL_MAX = 16;  // ページ一覧に出す件数

// ---- 端末の種類 ----
const DEVICE_TYPES = [
  { key: "desktop", label: "パソコン" },
  { key: "mobile", label: "スマートフォン" },
  { key: "tablet", label: "タブレット" },
  { key: "tv", label: "テレビ (スマートTV)" },
  { key: "console", label: "ゲーム機" },
  { key: "bot", label: "ボット・クローラー" },
  { key: "other", label: "その他 (判別できない端末)" },
];

const UA = {
  bot: /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|python-requests|curl\/|wget\/|go-http-client|httpclient|axios\/|node-fetch|undici|okhttp|libwww-perl|headlesschrome|phantomjs|monitor|uptime|pingdom|statuscake|lighthouse/i,
  console: /playstation|ps4|ps5|xbox|nintendo|switch/i,
  tv: /smarttv|smart-tv|tizen|web0s|netcast|appletv|apple\s?tv|googletv|google\s?tv|android\s?tv|roku|firetv|fire\s?tv|aft[0-9a-z]{1,4}\b|crkey|bravia|hbbtv|viera|aquos|skyworth|hisense|coocaa|tv\s?browser|large\s?screen/i,
  tablet: /ipad|tablet|playbook|silk\/|kindle|nexus\s?(?:7|9|10)\b/i,
  mobile: /mobi|iphone|ipod|windows phone|blackberry|opera mini|opera mobi|iemobile|webos|palm|droid.+mobile|android.+mobile/i,
};

function classifyDevice(ua) {
  const s = String(ua || "");
  if (!s) return "other";
  if (UA.bot.test(s)) return "bot";
  if (UA.console.test(s)) return "console";
  if (UA.tv.test(s) && !/mobi/i.test(s)) return "tv";
  if (UA.tablet.test(s) || (/android/i.test(s) && !/mobile/i.test(s))) return "tablet";
  if (UA.mobile.test(s)) return "mobile";
  return "desktop";
}

function classifyBrowser(ua) {
  const s = String(ua || "");
  if (!s) return "不明";
  if (/Edg(?:e|A|iOS)?\//i.test(s)) return "Microsoft Edge";
  if (/OPR\/|Opera/i.test(s)) return "Opera";
  if (/SamsungBrowser\//i.test(s)) return "Samsung Internet";
  if (/CriOS\/|Chrome\//i.test(s)) return "Google Chrome";
  if (/FxiOS\/|Firefox\//i.test(s)) return "Firefox";
  if (/Safari\//i.test(s) && /Version\//i.test(s)) return "Safari";
  if (/MSIE |Trident\//i.test(s)) return "Internet Explorer";
  return "その他";
}

function classifyOS(ua) {
  const s = String(ua || "");
  if (!s) return "不明";
  if (/CrOS/i.test(s)) return "ChromeOS";
  if (/Windows NT|Windows Phone/i.test(s)) return "Windows";
  if (/iPhone|iPad|iPod/i.test(s)) return "iOS / iPadOS";
  if (/Android/i.test(s)) return "Android";
  if (/Mac OS X|Macintosh/i.test(s)) return "macOS";
  if (/Linux|X11/i.test(s)) return "Linux";
  return "その他";
}

// ---- 集計用の入れ物 ----
function newBucket() {
  return {
    desktop: 0, mobile: 0, tablet: 0, tv: 0, console: 0, bot: 0, other: 0,
    // 機種ごとの応答時間合計とエラー数
    msSum: { desktop: 0, mobile: 0, tablet: 0, tv: 0, console: 0, bot: 0, other: 0 },
    errors: { desktop: 0, mobile: 0, tablet: 0, tv: 0, console: 0, bot: 0, other: 0 },
  };
}

const totals = {
  requests: 0,
  humanRequests: 0, // ボットを除いたリクエスト
  ok: 0,            // 2xx/3xx
  clientError: 0,   // 4xx
  serverError: 0,   // 5xx
  msSum: 0,
  bytes: 0,
  devices: newBucket(),
  browsers: new Map(),
  os: new Map(),
  pages: new Map(),
};

// アクセス履歴 (ボットを除く)
const minuteSlots = new Array(MINUTE_SLOTS).fill(0);
const hourSlots = new Array(HOUR_SLOTS).fill(0);
let lastMinuteKey = -1;
let lastHourKey = -1;

function bumpMap(map, key, max) {
  if (map.size >= max && !map.has(key)) {
    // 上限に達したら、いちばん古い(最初に入った)項目を捨てる
    map.delete(map.keys().next().value);
  }
  map.set(key, (map.get(key) || 0) + 1);
}

function advanceTimeSlots(now) {
  const minuteKey = Math.floor(now / 60000);
  if (lastMinuteKey < 0) lastMinuteKey = minuteKey;
  if (minuteKey > lastMinuteKey) {
    const shift = Math.min(MINUTE_SLOTS, minuteKey - lastMinuteKey);
    for (let i = 0; i < shift; i++) { minuteSlots.shift(); minuteSlots.push(0); }
    lastMinuteKey = minuteKey;
  }
  const hourKey = Math.floor(now / 3600000);
  if (lastHourKey < 0) lastHourKey = hourKey;
  if (hourKey > lastHourKey) {
    const shift = Math.min(HOUR_SLOTS, hourKey - lastHourKey);
    for (let i = 0; i < shift; i++) { hourSlots.shift(); hourSlots.push(0); }
    lastHourKey = hourKey;
  }
}

// ページのパスの正規化: 動画IDなどの長い部分は「:id」にまとめ、集計の種類を増やしすぎない
function pageKeyOf(rawPath) {
  let p = String(rawPath || "/").split("?")[0];
  try { p = decodeURIComponent(p); } catch (e) { /* そのまま */ }
  if (p.length > MAX_PATH_LEN) p = p.slice(0, MAX_PATH_LEN);
  p = p
    .replace(/\/+$/, "") || "/";
  p = p
    .replace(/^\/wkt\/(watch|p|c|live)\/[^/]+/, "/wkt/$1/:id")
    .replace(/^\/wkt\/yt\/[^/]+/, "/wkt/yt/:id")
    .replace(/^\/other\/x\/api\/tweet\/[^/]+/, "/other/x/api/tweet/:id")
    .replace(/^\/chat\/api\/image\/[^/]+/, "/chat/api/image/:id")
    .replace(/^\/game\/games\/[^/]+/, "/game/games/:id")
    .replace(/^\/other\/ttv\/(ch|v|c|l|cat)\/[^/]+/, "/other/ttv/$1/:id")
    .replace(/^\/[a-f0-9]{16,}$/i, "/:hash");
  return p;
}

// ---- 記録 ----
function record(req, res, elapsedMs) {
  try {
    const p = String(req.path || req.originalUrl || "/");
    if (IGNORE_PATH.test(p)) return;

    const now = Date.now();
    advanceTimeSlots(now);

    const ua = req.get ? (req.get("user-agent") || "") : "";
    const device = classifyDevice(ua);
    const browser = classifyBrowser(ua);
    const os = classifyOS(ua);
    const status = Number(res.statusCode) || 0;
    const ms = Math.max(0, Math.round(Number(elapsedMs) || 0));
    const isServerError = status >= 500;
    const isClientError = status >= 400 && status < 500;
    const isBot = device === "bot";

    totals.requests++;
    totals.msSum += ms;
    if (isServerError) totals.serverError++;
    else if (isClientError) totals.clientError++;
    else totals.ok++;
    try { totals.bytes += Number(res.getHeader("content-length")) || 0; } catch (e) { /* 無視 */ }

    totals.devices[device]++;
    totals.devices.msSum[device] += ms;
    if (isServerError) totals.devices.errors[device]++;
    bumpMap(totals.browsers, browser, 20);
    bumpMap(totals.os, os, 20);

    // ページ別 (画面のGETだけ。APIや送信は含めない)
    if ((req.method === "GET" || req.method === "HEAD") && status < 400 && !/^\/api\//.test(p) && !/\/api\//.test(p)) {
      if (!isBot) bumpMap(totals.pages, pageKeyOf(p), MAX_PAGES);
    }

    if (!isBot) {
      totals.humanRequests++;
      minuteSlots[MINUTE_SLOTS - 1]++;
      hourSlots[HOUR_SLOTS - 1]++;
    }
  } catch (e) {
    // 計測の失敗で本体の応答を壊さない
  }
}

// Express ミドルウェア
function middleware(req, res, next) {
  const start = process.hrtime.bigint();
  res.on("finish", () => {
    const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
    record(req, res, elapsed);
  });
  next();
}

function share(count, total) {
  if (!total) return 0;
  return Math.round((count / total) * 1000) / 10; // 小数1桁の %
}

// 画面に渡す集計スナップショット (JSON化できるプレーンな値のみ)
function snapshot() {
  const now = Date.now();
  advanceTimeSlots(now);

  const deviceTotal = DEVICE_TYPES.reduce((s, d) => s + (totals.devices[d.key] || 0), 0);
  const humanTotal = deviceTotal - (totals.devices.bot || 0);

  const devices = DEVICE_TYPES.map((d) => {
    const count = totals.devices[d.key] || 0;
    return {
      key: d.key,
      label: d.label,
      count,
      // 使用率はボットを除いた「人によるアクセス」に対する割合
      share: d.key === "bot" ? 0 : share(count, Math.max(0, humanTotal)),
      avgMs: count ? Math.round(totals.devices.msSum[d.key] / count) : 0,
      errors: totals.devices.errors[d.key] || 0,
    };
  });

  const mapToRows = (map) => {
    const rows = Array.from(map.entries()).map(([label, count]) => ({ label, count }));
    rows.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return rows.slice(0, 8).map((r) => ({ label: r.label, count: r.count, share: share(r.count, totals.requests) }));
  };

  const pages = Array.from(totals.pages.entries())
    .map(([path, count]) => ({ path, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, PAGE_LABEL_MAX);

  const minutes = [];
  for (let i = 0; i < MINUTE_SLOTS; i++) {
    const slotMinuteKey = lastMinuteKey - (MINUTE_SLOTS - 1 - i);
    const d = new Date(slotMinuteKey * 60000);
    minutes.push({
      t: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`,
      count: minuteSlots[i],
    });
  }
  const hours = [];
  for (let i = 0; i < HOUR_SLOTS; i++) {
    const slotHourKey = lastHourKey - (HOUR_SLOTS - 1 - i);
    const d = new Date(slotHourKey * 3600000);
    hours.push({
      t: `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}時`,
      count: hourSlots[i],
    });
  }

  return {
    startedAt: new Date(STARTED_AT).toISOString(),
    now: new Date(now).toISOString(),
    uptimeSec: Math.floor((now - STARTED_AT) / 1000),
    requests: {
      total: totals.requests,
      human: totals.humanRequests,
      ok: totals.ok,
      clientError: totals.clientError,
      serverError: totals.serverError,
      avgMs: totals.requests ? Math.round(totals.msSum / totals.requests) : 0,
      bytes: totals.bytes,
    },
    activity: {
      perMinute: minutes,
      perHour: hours,
      lastMinute: minuteSlots[MINUTE_SLOTS - 1],
      lastHour: hourSlots[HOUR_SLOTS - 1],
    },
    devices,
    deviceTotal,
    humanTotal: Math.max(0, humanTotal),
    browsers: mapToRows(totals.browsers),
    os: mapToRows(totals.os),
    pages,
  };
}

// テスト用: 集計をリセット
function reset() {
  totals.requests = 0; totals.humanRequests = 0; totals.ok = 0;
  totals.clientError = 0; totals.serverError = 0; totals.msSum = 0; totals.bytes = 0;
  totals.devices = newBucket();
  totals.browsers.clear(); totals.os.clear(); totals.pages.clear();
  minuteSlots.fill(0); hourSlots.fill(0);
  lastMinuteKey = -1; lastHourKey = -1;
}

module.exports = {
  middleware,
  snapshot,
  classifyDevice,
  classifyBrowser,
  classifyOS,
  pageKeyOf,
  __reset: reset,
  __record: record,
};
