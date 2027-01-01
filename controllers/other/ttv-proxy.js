const wrap = require("../../server/async-handler.js");
const { isTrustedProxyRequest } = require("../../server/client-ip.js");
// Twitch の HLS マニフェスト（m3u8）だけを中継する小さなプロキシ。
//
// なぜ必要か:
//   - usher.ttvnw.net (master プレイリスト) は ACAO を返さないので、ブラウザの fetch / hls.js は読めない
//   - *.playlist.ttvnw.net (variant プレイリスト) は foreign Origin が付くと 403 を返す
//   一方、映像セグメント (*.hls.ttvnw.net 等) は ACAO: * で誰でも読めるので、ここでは中継しない。
//   通信量の 99% 以上はセグメントなので、これで中継量を 1/100 程度に抑えられる。
//
// 動き:
//   - usher の master を取得 → プレイリスト内の variant URL (絶対URL) だけを "/other/ttv/proxy?u=..." に書き換えて返す
//   - variant の中身はそのまま返す (segment URL は絶対URLのまま → ブラウザが CDN から直接取得する)
//   - 圧縮はしない (m3u8 は恒等(identity)エンコーディングで返すこと。HLS の再生系 —
//     Apple の AVFoundation (Safari native HLS) など — は Content-Encoding(br/gzip) を
//     透過的に解凍せず、プレイリストのパースに失敗して MEDIA_ERR_SRC_NOT_SUPPORTED になるため)。
//
// セキュリティ:
//   - 本文は最大 MAX_BYTES (1MB) まで。超えたら 502
//   - タイムアウト TIMEOUT_MS
const express = require("express");
const router = express.Router();

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:159.0) Gecko/20100101 Firefox/159.0";
const PROXY_PATH = "/other/ttv/proxy";
const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 10000;
const MAX_REDIRECTS = 2;

function header(req, name) {
  const value = req && typeof req.get === "function" ? req.get(name) : "";
  return typeof value === "string" ? value.trim() : "";
}

// Host / Origin は URL として検証する。userinfo・path・複数ホストを
// そのまま自分のオリジンと見なさない。
function canonicalHost(url) {
  const hostname = url.hostname.toLowerCase();
  const port = url.port;
  // Host ヘッダにはスキームがないため、80/443 の両方を既定ポートとして
  // 正規化する。Origin 側も同じ関数で比較する。
  return port && port !== "80" && port !== "443" ? `${hostname}:${port}` : hostname;
}

function normalizeHost(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw || raw.includes(",") || /[\\\s/@]/.test(raw)) return "";
  try {
    const url = new URL(`http://${raw}`);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return "";
    return canonicalHost(url);
  } catch {
    return "";
  }
}

// x-forwarded-host は信頼できるソケットから来た場合だけ使う。複数ある
// 場合は、直近のプロキシが追記した右端を使い、不正な値があれば拒否する。
function requestHost(req, env = process.env) {
  const host = normalizeHost(header(req, "host"));
  if (!host) return "";
  const forwarded = header(req, "x-forwarded-host");
  const trusted = isTrustedProxyRequest(req, env);
  // 信用できない接続元が X-Forwarded-Host を付けた場合は、Host に
  // フォールバックせず拒否する。偽装の余地を残さないため。
  if (forwarded && !trusted) return "";
  if (!forwarded) return host;
  const parts = forwarded.split(",").map((part) => part.trim()).filter(Boolean);
  if (!parts.length || parts.some((part) => !normalizeHost(part))) return "";
  return normalizeHost(parts[parts.length - 1]);
}

// このアプリ内から呼ばれたかどうか。Fetch Metadata の same-origin だけを
// 信用せず、存在する Origin / Referer も同じオリジンであることを確認する。
// ブラウザから付けられない値を非ブラウザが偽装しても、直開き・他サイトの
// リクエストを許可しないように、証拠が無いときは拒否する。
function isSameApp(req, env = process.env) {
  const site = header(req, "sec-fetch-site").toLowerCase();
  if (site && site !== "same-origin") return false;
  const origin = header(req, "origin");
  const referer = header(req, "referer");
  if (!origin && !referer && site !== "same-origin") return false;
  const self = requestHost(req, env);
  if (!self) return false;
  for (const value of [origin, referer]) {
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol !== "http:" && url.protocol !== "https:") return false;
      if (canonicalHost(url) !== self) return false;
    } catch {
      return false;
    }
  }
  return true;
}

// https かつ host が許可リストに合致し、ユーザー情報・標準外ポートを持たない URL だけを通す
function parseUpstream(raw) {
  let url;
  try { url = new URL(String(raw || "")); } catch { return null; }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== "443") return null;
  const h = url.hostname.toLowerCase();
  if (h === "usher.ttvnw.net") return url;
  if (h === "playlist.ttvnw.net" || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.playlist\.ttvnw\.net$/.test(h)) return url;
  return null;
}

const isUsher = (url) => url.hostname.toLowerCase() === "usher.ttvnw.net";

// master プレイリスト内の variant (絶対URL) だけを、このプロキシ経由に書き換える。
// セグメント・EXT-X-KEY・EXT-X-MAP など、その他の絶対URLはそのまま残す (ブラウザが直接読む)。
function rewriteMaster(text) {
  return text.replace(/https:\/\/[A-Za-z0-9.-]*playlist\.ttvnw\.net\/[^\s"',]+/g, (m) => PROXY_PATH + "?u=" + encodeURIComponent(m));
}

// Origin を付けずに取得する (付けると variant が 403 になる)。
// リダイレクトは手動で処理し、遷移先を毎回 parseUpstream で再検証する。
async function fetchUpstream(url, redirectsLeft) {
  const res = await fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "User-Agent": UA, "Accept": "application/vnd.apple.mpegurl, application/x-mpegURL, */*" },
  });
  if (res.status >= 300 && res.status < 400) {
    if (redirectsLeft <= 0) throw new Error("リダイレクトが多すぎます");
    const loc = res.headers.get("location");
    let next = null;
    try { next = loc && parseUpstream(new URL(loc, url).toString()); } catch { /* fall through */ }
    if (!next) throw new Error("許可されていないリダイレクト先です");
    return fetchUpstream(next, redirectsLeft - 1);
  }
  return res;
}

async function readBodyWithLimit(res) {
  const cl = Number(res.headers.get("content-length") || 0);
  if (cl > MAX_BYTES) throw new Error("マニフェストが大きすぎます (Content-Length: " + cl + ")");
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) { await reader.cancel(); throw new Error("マニフェストが大きすぎます (1MB超)"); }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

router.get("/", wrap(async (req, res) => {
  // アプリ外からの利用を拒否 (URL 直開き・他ドメインからのアクセス)
  if (!isSameApp(req)) {
    console.error("TTV proxy denied: Sec-Fetch-Site=" + (req.get("sec-fetch-site") || "-") + " Referer=" + (req.get("referer") ? "有" : "無"));
    return res.status(403).type("text/plain; charset=utf-8").send("このアプリ内からのみ利用できます。\n");
  }
  const upstream = parseUpstream(req.query.u);
  if (!upstream) {
    return res.status(400).type("text/plain; charset=utf-8").send("許可されていないURLです。\n");
  }
  try {
    const up = await fetchUpstream(upstream, MAX_REDIRECTS);
    if (!up.ok) {
      console.error("TTV proxy upstream HTTP " + up.status + " for " + upstream.hostname);
      return res.status(502).type("text/plain; charset=utf-8").send("TwitchがHTTP " + up.status + " を返しました。\n");
    }
    let body = await readBodyWithLimit(up);
    let text = body.toString("utf8");
    if (isUsher(upstream)) text = rewriteMaster(text);
    body = Buffer.from(text, "utf8");

    // 圧縮はしない (上のコメント参照)。HLS プレイリストの再生系は Content-Encoding を
    // 解凍しない。中身は小さいので恒等で返す。
    res.status(200);
    res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
    res.setHeader("Content-Length", String(body.length));
    // no-transform: CDN/エッジによる再エンコード禁止 (Vercel/Cloudflare が
    // Content-Encoding を付け替えて AVFoundation を壊すのを防ぐ)
    res.setHeader("Cache-Control", "no-store, no-transform");
    // 同一オリジン専用なので CORS 許可は不要。他サイトからの読み込み・埋め込みも拒否する
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(body);
  } catch (e) {
    console.error("TTV proxy error:", e);
    if (!res.headersSent) {
      const msg = e && e.name === "TimeoutError" ? "Twitchへの接続がタイムアウトしました。" : "プロキシでエラーが発生しました: " + (e && e.message ? e.message : e);
      res.status(502).type("text/plain; charset=utf-8").send(msg + "\n");
    }
  }
}));

module.exports = router;
// テスト用。Express の router 自体はそのまま mount できる。
module.exports.isSameApp = isSameApp;
module.exports.normalizeHost = normalizeHost;
module.exports.requestHost = requestHost;
