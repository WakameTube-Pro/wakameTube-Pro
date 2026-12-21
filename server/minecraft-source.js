"use strict";
// ゲーム「Minecraft HTML Edition」(単体の巨大なHTML・約30MB)の中身を、GitHub のリポジトリから取得する部品。
//   取得元(既定): https://github.com/WakameTube-Pro/MINECRAFT-HTML_Edition の main ブランチ直下の index.html
//                 (= https://raw.githubusercontent.com/WakameTube-Pro/MINECRAFT-HTML_Edition/main/index.html)
//
// 動き(「auto」。既定):
//   1. GitHub から取得して、メモリに覚える(10分は取りに行かない。10分たったら ETag で「変わっていなければ 304」の確認だけ)。
//      リポジトリを更新してから反映されるまでは、最大15分ほど(このサイトの記憶10分 + 取得元 raw.githubusercontent.com が最大5分キャッシュするため)。
//      取得できたら、gzip 圧縮を1回だけ裏で作って覚える(30MB を毎回圧縮しない。lib: zlib、level 9、約1秒)。
//   2. 取得できない(リポジトリに index.html がまだ無い・GitHub に届かない・時間切れ・大きすぎる・HTML ではない)ときは、
//      ・前に取得できた版があれば、それをそのまま返す(古くても動かす)
//      ・なければ、このサイトに同梱している views/game/games/minecraft.html を返す
//      失敗したら60秒は取りに行かない(GitHub を叩き続けない)。
//   3. 初回の取得が15秒かかっても終わらないときは、そのリクエストだけ同梱ファイルを返し、取得は裏で続ける(次から使える)。
// 環境変数:
//   MINECRAFT_SOURCE_URL … 取得元を変える。https://raw.githubusercontent.com/ か https://cdn.jsdelivr.net/gh/ のURLだけ。正しくない値は無視して既定を使う
//   MINECRAFT_SOURCE=bundled … 取得せず、いつも同梱ファイルを返す
// 注意: 取得したHTMLは、このサイトと同じ「オリジン」で動く(保存データ・ログイン後のページと同じ場所)。
//       取得元のリポジトリに書き込める人は、そのままこのサイトで動くコードを書けるので、GitHub のアカウント(2段階認証など)は守ること。

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");

// gzip を、メインの処理を止めずに(スレッドプールで)作る。失敗しても null(その場合は、通常の圧縮にまかせる)
function gzipBuffer(buf, level) {
  return new Promise((resolve) => zlib.gzip(buf, { level: level || 9 }, (err, out) => resolve(err ? null : out)));
}
// gzip 用の ETag(中身が違うので、同じ ETag にしない)
function gzipEtag(etag) { return typeof etag === "string" && etag.endsWith('"') ? etag.slice(0, -1) + '-gzip"' : etag; }

const DEFAULT_URL = "https://raw.githubusercontent.com/WakameTube-Pro/MINECRAFT-HTML_Edition/main/index.html";
const BUNDLED_FILE = path.join(__dirname, "..", "views", "game", "games", "minecraft.html");

const DEFAULTS = {
  ttlMs: 10 * 60 * 1000,        // 取得できたあと、取りに行かない時間
  failTtlMs: 60 * 1000,         // 失敗したあと、取りに行かない時間
  timeoutMs: 60 * 1000,         // 取得全体(本文を読み終わるまで)の制限時間
  waitMs: 15 * 1000,            // 初回の取得を待つ時間(これを過ぎたら同梱ファイルを返す)
  maxBytes: 100 * 1024 * 1024,  // GitHub のファイルの上限と同じ
  minBytes: 1024,               // これより小さいものは、ゲームのHTMLではないとみなす
  logIntervalMs: 10 * 60 * 1000 // 同じ失敗理由は、この間隔でしかログに出さない
};

// 環境変数の値から、使ってよい取得元URLを取り出す。使えなければ null。
//   - https://raw.githubusercontent.com/〜 と https://cdn.jsdelivr.net/gh/〜 だけ(自分のパソコンでの確認用に、localhost の http:// も可)
//   - ユーザー名・パスワード入りは拒否。#〜 は捨てる
function parseSourceUrl(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text || text.length > 500) return null;
  let u;
  try { u = new URL(text); } catch (e) { return null; }
  if (u.username || u.password) return null;
  u.hash = "";
  const host = u.hostname.toLowerCase();
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  if (u.protocol === "https:") {
    if (host === "raw.githubusercontent.com" && u.pathname.length > 1) return u.href;
    if (host === "cdn.jsdelivr.net" && u.pathname.startsWith("/gh/") && u.pathname.length > 4) return u.href;
    return null;
  }
  if (u.protocol === "http:" && isLocal && u.pathname.length > 1) return u.href;
  return null;
}

// 先頭が <!DOCTYPE html か <html のものだけ、HTML とみなす(404 の文字・JSON・空のファイルなどを弾く)
function looksLikeHtml(buf) {
  if (!buf || buf.length === 0) return false;
  const head = buf.subarray(0, 2048).toString("latin1").replace(/^\uFEFF|^\xEF\xBB\xBF/, "").trimStart().toLowerCase();
  return head.startsWith("<!doctype html") || head.startsWith("<html");
}

function createMinecraftSource(options) {
  const o = Object.assign({}, DEFAULTS, options || {});
  const url = o.url || DEFAULT_URL;
  const mode = o.mode === "bundled" ? "bundled" : "auto";
  const now = o.now || (() => Date.now());
  const log = o.logger || ((m) => console.warn(m));
  const doFetch = o.fetchImpl || ((...a) => fetch(...a));

  let cache = null;          // { body, etag, upstreamEtag, fetchedAt, expiresAt }
  let failUntil = 0;
  let inflight = null;
  let lastLogReason = "";
  let lastLogAt = 0;

  function logFailure(reason) {
    const t = now();
    if (reason === lastLogReason && t - lastLogAt < o.logIntervalMs) return;
    lastLogReason = reason; lastLogAt = t;
    try { log("[minecraft] GitHub から取得できませんでした: " + reason + (cache ? "（前に取得した版を使います）" : "（同梱ファイルを使います）")); } catch (e) { /* ログで落とさない */ }
  }

  async function readBody(res, signal) {
    const len = Number(res.headers.get("content-length"));
    if (Number.isFinite(len) && len > o.maxBytes) throw new Error("ファイルが大きすぎます(" + len + " バイト)");
    if (!res.body || typeof res.body.getReader !== "function") {
      const ab = Buffer.from(await res.arrayBuffer());
      if (ab.length > o.maxBytes) throw new Error("ファイルが大きすぎます(" + ab.length + " バイト)");
      return ab;
    }
    const reader = res.body.getReader();
    const chunks = []; let total = 0;
    for (;;) {
      if (signal.aborted) throw new Error("時間切れ");
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > o.maxBytes) { try { await reader.cancel(); } catch (e) { /* 無視 */ } throw new Error("ファイルが大きすぎます(" + o.maxBytes + " バイトを超えました)"); }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
    return Buffer.concat(chunks, total);
  }

  async function refresh() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), o.timeoutMs);
    try {
      const headers = { "User-Agent": "wakameTube-Pro", Accept: "text/html,*/*;q=0.8" };
      if (cache && cache.upstreamEtag) headers["If-None-Match"] = cache.upstreamEtag;
      let res;
      try { res = await doFetch(url, { headers, redirect: "follow", signal: controller.signal }); }
      catch (e) { throw new Error(controller.signal.aborted ? "時間切れ" : "通信に失敗しました(" + (e && e.message ? e.message : e) + ")"); }
      if (res.status === 304 && cache) {
        cache.expiresAt = now() + o.ttlMs;
        try { await res.arrayBuffer(); } catch (e) { /* 無視 */ }
        failUntil = 0;
        return cache;
      }
      if (res.status !== 200) {
        try { await res.arrayBuffer(); } catch (e) { /* 無視 */ }
        throw new Error("HTTP " + res.status + (res.status === 404 ? "（リポジトリに index.html がまだ無いようです）" : ""));
      }
      const body = await readBody(res, controller.signal);
      if (body.length < o.minBytes) throw new Error("ファイルが小さすぎます(" + body.length + " バイト)");
      if (!looksLikeHtml(body)) throw new Error("HTML ではありません");
      const etag = '"mc-' + crypto.createHash("sha1").update(body).digest("hex").slice(0, 24) + '"';
      const t = now();
      cache = { body, etag, upstreamEtag: res.headers.get("etag") || "", fetchedAt: t, expiresAt: t + o.ttlMs, gzip: null, gzipPromise: null };
      const entry = cache;
      entry.gzipPromise = gzipBuffer(body, o.gzipLevel).then((g) => { entry.gzip = g; return g; });
      failUntil = 0;
      lastLogReason = "";
      return cache;
    } finally {
      clearTimeout(timer);
    }
  }

  function startRefresh() {
    if (inflight) return inflight;
    inflight = refresh()
      .catch((e) => { failUntil = now() + o.failTtlMs; logFailure(e && e.message ? e.message : String(e)); return null; })
      .finally(() => { inflight = null; });
    return inflight;
  }

  // 取得した版を、呼び出し側に渡す形にする(gzip は、できていれば入る。できるのを待ちたい人は gzipPromise)
  function view(c) { return { source: "github", body: c.body, etag: c.etag, fetchedAt: c.fetchedAt, gzip: c.gzip, gzipPromise: c.gzipPromise }; }

  // 返り値: { source: "github", body, etag, fetchedAt, gzip, gzipPromise } か { source: "bundled" }
  async function get() {
    if (mode === "bundled") return { source: "bundled" };
    const t = now();
    if (cache && t < cache.expiresAt) return view(cache);
    if (t < failUntil) return cache ? view(cache) : { source: "bundled" };
    const p = startRefresh();
    let r;
    if (cache) r = await p;                                   // 古い版がある: 確認が終わるのを待つ(失敗しても古い版を返す)
    else {                                                    // 初回: 待ちすぎない
      let waitTimer;
      const slow = new Promise((resolve) => { waitTimer = setTimeout(() => resolve("slow"), o.waitMs); });
      try { r = await Promise.race([p, slow]); } finally { clearTimeout(waitTimer); }
      if (r === "slow") return { source: "bundled" };
    }
    const c = r || cache;
    return c ? view(c) : { source: "bundled" };
  }

  return { get, url, mode, bundledFile: o.bundledFile || BUNDLED_FILE };
}

// 同梱ファイル(views/game/games/minecraft.html)を、1回だけ読んで・gzip して・覚える。ファイルが変わったら(更新日時かサイズ)読み直す。
// ファイルが無いときは、ENOENT のまま例外を投げる(呼び出し側が 503 にする)。
function createBundledSource(file, options) {
  const o = Object.assign({ gzipLevel: 9 }, options || {});
  const target = file || BUNDLED_FILE;
  let entry = null, loading = null;
  async function load(st) {
    const body = await fs.promises.readFile(target);
    const etag = '"mcb-' + crypto.createHash("sha1").update(body).digest("hex").slice(0, 24) + '"';
    const e = { source: "bundled", body, etag, mtimeMs: st.mtimeMs, size: st.size, gzip: null, gzipPromise: null };
    e.gzipPromise = gzipBuffer(body, o.gzipLevel).then((g) => { e.gzip = g; return g; });
    entry = e;
    return e;
  }
  async function get() {
    const st = await fs.promises.stat(target);
    if (entry && entry.mtimeMs === st.mtimeMs && entry.size === st.size) return entry;
    if (!loading) loading = load(st).finally(() => { loading = null; });
    return loading;
  }
  return { get, file: target };
}
const bundled = createBundledSource(BUNDLED_FILE);

// 環境変数の組み合わせごとに、1つだけ作って使い回す(変えたら作り直す。取得した版の記憶もその間は残る)
let current = null, currentKey = "";
function forEnv(env) {
  const e = env || process.env;
  const url = parseSourceUrl(e.MINECRAFT_SOURCE_URL) || DEFAULT_URL;
  const mode = String(e.MINECRAFT_SOURCE || "").trim().toLowerCase() === "bundled" ? "bundled" : "auto";
  const key = mode + "|" + url;
  if (!current || key !== currentKey) { current = createMinecraftSource({ url, mode }); currentKey = key; }
  return current;
}

module.exports = { DEFAULT_URL, BUNDLED_FILE, DEFAULTS, parseSourceUrl, looksLikeHtml, createMinecraftSource, createBundledSource, bundled, gzipEtag, forEnv };
