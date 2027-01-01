"use strict";

const wrap = require("./async-handler.js");
// Utopia Proxy (Web Proxy) — サイト内で使えるリバース型の Web プロキシ。
//
// 以前の実装は iframe に上流 URL をそのまま入れるだけで、X-Frame-Options や
// CSP で埋め込みを拒否するサイトは軒並み表示できなかった。
// ここではサーバー側で上流ページを取得し、
//   - HTML のリンク・フォーム・画像・CSS・スクリプト URL を /tools/pro/utopia/... に書き換える
//   - CSS の url() / @import を絶対 URL に直してプロキシ経由にする
//   - Cookie をブラウザごとのサーバー側ジャーに保存して上流へ送る
//   - 上流の Location を追い、フォーム送信 (GET/POST) も中継する
// ことで、iframe 内でページ移動できるようにしている。
//
// セキュリティ:
//   - http/https のみ許可
//   - localhost / プライベート IP / link-local / 予約アドレスへの接続を拒否 (SSRF 対策)
//     URL のホスト名は毎回 DNS 解決して、割り当てられた全 IP を検査する
//   - 上流の Set-Cookie はブラウザに渡さず、ユーザーごとのジャーに保管する
//   - 上流の CSP / X-Frame-Options などは埋め込みの妨げになるので応答から外す
//   - プロキシしたページは同一オリジンで動くため、既定(UTOPIA_PROXY=on)では上流の
//     JavaScript・アクティブ要素を除去してから返す(同一オリジンのセッションを守るため)。
//     上流スクリプトの実行を許可する場合は、リスクを理解したうえで UTOPIA_PROXY=on-unsafe を設定する。
//   - DNS 検査と実際の接続の間で名前解決が変わる(DNS rebinding)余地をなくすため、
//     接続時に使う lookup でも解決結果のIPを検証してから接続する。
//
// 参考: 添付されていた utopia-php/proxy (proxy-main.zip) は PHP 8.5 + Swoole が必要な
// TCP/HTTP/SMTP の中継ライブラリで、この環境 (Node.js のみ) では動かせない。
// サイト内の「Utopia Proxy」ツールとしては、同じ役割 (HTTP の中継) を Node で実装している。

const express = require("express");
const dns = require("dns");
const dnsPromises = dns.promises;
const net = require("net");
const crypto = require("crypto");
const { Readable } = require("stream");
const undici = require("undici");
const { isPrivateAddress } = require("./safe-url.js");

const BASE_PATH = "/tools/pro/utopia";
const PAGE_PATH = BASE_PATH + "/page";
const ASSET_PATH = BASE_PATH + "/asset";
const SUBMIT_PATH = BASE_PATH + "/submit";

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const UPSTREAM_TIMEOUT_MS = 30000;
const MAX_REDIRECTS = 6;
const MAX_HTML_BYTES = 12 * 1024 * 1024;
const MAX_CSS_BYTES = 8 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

class UtopiaError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "UtopiaError";
    this.status = status || 500;
  }
}

// ---------------------------------------------------------------------------
// URL 検証 (SSRF 対策)
// ---------------------------------------------------------------------------

function isBlockedIp(ip) {
  let s = String(ip || "").trim().toLowerCase();
  if (!s) return true;
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);

  // safe-url.js の判定(NAT64 64:ff9b::/96・6to4 2002::/16・IPv4射影などを含む)を共通化する
  if (isPrivateAddress(s)) return true;
  if (/^100::/.test(s)) return true; // discard
  if (/^fec/.test(s)) return true; // 旧サイトローカル
  return false;
}

// 接続直前のDNS解決結果を検査し、公開IPの1つにだけ接続させる(DNS rebinding 対策)。
function safeUndiciLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return callback(err);
    const list = Array.isArray(addrs) ? addrs : [{ address: addrs, family: options.family || 0 }];
    const safe = list.filter((a) => a && !isBlockedIp(a.address));
    if (!safe.length) {
      const e = new UtopiaError("アクセス禁止: プライベートなアドレスには接続できません。", 403);
      return callback(e);
    }
    // 検査済みの1件だけを返して接続先を固定する。undici/Node のlookupは
    // options.all === true のときは配列を返す契約なので、両方を正しく返す。
    const selected = safe[0];
    if (options.all) return callback(null, [{ address: selected.address, family: selected.family }]);
    callback(null, selected.address, selected.family);
  });
}

const safeDispatcher = new undici.Agent({
  connect: { lookup: safeUndiciLookup },
});

function isBlockedHostname(host) {
  const h = String(host || "").toLowerCase().replace(/\.$/, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".home.arpa")) return true;
  return false;
}

/**
 * 入力 URL を正規化し、同期的にわかる範囲の危険性を検査する。
 * (DNS 解決を伴う検査は assertPublicUrl で行う)
 */
function normalizeInputUrl(value) {
  if (typeof value !== "string") throw new UtopiaError("URLを指定してください。", 400);
  let s = value.trim();
  if (!s) throw new UtopiaError("URLを指定してください。", 400);
  if (/^\/\//.test(s)) s = "https:" + s;
  else if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = "https://" + s;

  let u;
  try {
    u = new URL(s);
  } catch (e) {
    throw new UtopiaError("無効な URL です。", 400);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new UtopiaError("HTTP / HTTPS の URL のみ対応しています。", 400);
  }
  if (!u.hostname) throw new UtopiaError("URL にホスト名がありません。", 400);
  if (u.username || u.password) {
    throw new UtopiaError("ユーザー名・パスワードを含む URL は使用できません。", 400);
  }

  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isBlockedHostname(host)) {
    throw new UtopiaError("アクセス禁止: ローカルアドレスは使用できません。", 403);
  }
  if (net.isIP(host) && isBlockedIp(host)) {
    throw new UtopiaError("アクセス禁止: プライベートなアドレスは使用できません。", 403);
  }
  return u;
}

/**
 * これから接続する URL のホストを DNS 解決し、宛先がすべて公開 IP であることを確認する。
 */
async function assertPublicUrl(urlStr) {
  let u;
  try {
    u = new URL(urlStr);
  } catch (e) {
    throw new UtopiaError("無効な URL です。", 400);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new UtopiaError("HTTP / HTTPS の URL のみ対応しています。", 403);
  }
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isBlockedHostname(host)) {
    throw new UtopiaError("アクセス禁止: ローカルアドレスは使用できません。", 403);
  }
  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw new UtopiaError("アクセス禁止: プライベートなアドレスは使用できません。", 403);
    }
    return;
  }

  let addrs;
  try {
    addrs = await dnsPromises.lookup(host, { all: true, verbatim: true });
  } catch (e) {
    throw new UtopiaError("ホスト名を解決できません: " + host, 502);
  }
  if (!addrs || !addrs.length) {
    throw new UtopiaError("ホスト名を解決できません: " + host, 502);
  }
  for (const a of addrs) {
    if (isBlockedIp(a.address)) {
      throw new UtopiaError("アクセス禁止: プライベートなアドレスには接続できません。", 403);
    }
  }
}

// ---------------------------------------------------------------------------
// Cookie ジャー (ブラウザごと。上流の Set-Cookie をサーバー側で保持する)
// ---------------------------------------------------------------------------

function defaultCookiePath(pathname) {
  if (!pathname || pathname.charAt(0) !== "/") return "/";
  const idx = pathname.lastIndexOf("/");
  if (idx <= 0) return "/";
  return pathname.slice(0, idx);
}

function cookieDomainMatches(host, domain) {
  return host === domain || host.endsWith("." + domain);
}

function cookiePathMatches(reqPath, cookiePath) {
  if (reqPath === cookiePath) return true;
  if (cookiePath.endsWith("/")) return reqPath.startsWith(cookiePath);
  return reqPath.startsWith(cookiePath + "/");
}

class CookieJar {
  constructor() {
    this.cookies = new Map(); // key: domain|path|name
    this.maxCookies = 600;
  }

  store(urlStr, setCookieLines) {
    if (!setCookieLines || !setCookieLines.length) return;
    let u;
    try {
      u = new URL(urlStr);
    } catch (e) {
      return;
    }
    const host = u.hostname.toLowerCase();
    const now = Date.now();

    for (const line of setCookieLines) {
      const parts = String(line || "").split(";");
      const first = parts.shift() || "";
      const eq = first.indexOf("=");
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      if (!name) continue;

      let domain = null;
      let path = null;
      let expires = null;
      let secure = false;
      for (const p of parts) {
        const i = p.indexOf("=");
        const k = (i >= 0 ? p.slice(0, i) : p).trim().toLowerCase();
        const v = i >= 0 ? p.slice(i + 1).trim() : "";
        if (k === "domain" && v) domain = v.replace(/^\.+/, "").toLowerCase();
        else if (k === "path" && v.charAt(0) === "/") path = v;
        else if (k === "expires") {
          const t = Date.parse(v);
          if (!Number.isNaN(t)) expires = t;
        } else if (k === "max-age") {
          const n = Number(v);
          if (Number.isFinite(n)) expires = now + n * 1000;
        } else if (k === "secure") secure = true;
      }

      let hostOnly = true;
      let storeDomain = host;
      if (domain) {
        // IP アドレスへの Domain 指定は拒否 (RFC 6265)
        if (net.isIP(host)) continue;
        if (!cookieDomainMatches(host, domain)) continue;
        hostOnly = false;
        storeDomain = domain;
      }
      const storePath = path || defaultCookiePath(u.pathname);
      const key = storeDomain + "|" + storePath + "|" + name;

      if (expires !== null && expires <= now) {
        this.cookies.delete(key);
        continue;
      }
      if (this.cookies.size >= this.maxCookies && !this.cookies.has(key)) {
        // 一番古いものを消す (Map は挿入順)
        const oldest = this.cookies.keys().next().value;
        if (oldest !== undefined) this.cookies.delete(oldest);
      }
      this.cookies.set(key, {
        name,
        value,
        domain: storeDomain,
        hostOnly,
        path: storePath,
        expires,
        secure,
      });
    }
  }

  getCookieHeader(urlObj) {
    if (!this.cookies.size) return "";
    const host = urlObj.hostname.toLowerCase();
    const reqPath = urlObj.pathname || "/";
    const isHttps = urlObj.protocol === "https:";
    const now = Date.now();
    const matched = [];
    for (const [key, c] of this.cookies) {
      if (c.expires !== null && c.expires <= now) {
        this.cookies.delete(key);
        continue;
      }
      if (c.secure && !isHttps) continue;
      const domainOk = c.hostOnly ? host === c.domain : cookieDomainMatches(host, c.domain);
      if (!domainOk) continue;
      if (!cookiePathMatches(reqPath, c.path)) continue;
      matched.push(c);
    }
    if (!matched.length) return "";
    matched.sort((a, b) => b.path.length - a.path.length);
    let header = "";
    for (const c of matched) {
      const part = (header ? "; " : "") + c.name + "=" + c.value;
      if (header.length + part.length > 8192) break;
      header += part;
    }
    return header;
  }
}

const jars = new Map(); // jarId -> { jar, touched }
const MAX_JARS = 200;
const JAR_COOKIE_NAME = "utopia_jar";

function getJar(req, res) {
  let id = req.cookies && req.cookies[JAR_COOKIE_NAME];
  if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) {
    id = crypto.randomBytes(16).toString("hex");
    if (res && !res.headersSent) {
      const secure = req.secure ? "; Secure" : "";
      res.append(
        "Set-Cookie",
        `${JAR_COOKIE_NAME}=${id}; Path=${BASE_PATH}; HttpOnly; SameSite=Lax; Max-Age=2592000${secure}`
      );
    }
  }
  let entry = jars.get(id);
  if (!entry) {
    entry = { jar: new CookieJar(), touched: Date.now() };
    jars.set(id, entry);
    if (jars.size > MAX_JARS) {
      const sorted = [...jars.entries()].sort((a, b) => a[1].touched - b[1].touched);
      for (let i = 0; i < sorted.length - MAX_JARS; i++) jars.delete(sorted[i][0]);
    }
  }
  entry.touched = Date.now();
  return entry.jar;
}

// ---------------------------------------------------------------------------
// HTML / CSS の URL 書き換え
// ---------------------------------------------------------------------------

function encodeJsonForScript(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttrValue(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function decodeHtmlEntities(value) {
  if (typeof value !== "string" || value.indexOf("&") < 0) return value;
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|quot|apos|lt|gt|nbsp);?/g, (m, ent) => {
    const e = ent.toLowerCase();
    if (e === "amp") return "&";
    if (e === "quot") return '"';
    if (e === "apos") return "'";
    if (e === "lt") return "<";
    if (e === "gt") return ">";
    if (e === "nbsp") return " ";
    if (e.charAt(0) === "#") {
      const code = e.charAt(1) === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch (err) {
          return m;
        }
      }
    }
    return m;
  });
}

function isIgnoredScheme(v) {
  return /^(?:javascript|mailto|tel|sms|data|blob|about|magnet|file|ftp|intent|viber|whatsapp|line):/i.test(v);
}

function resolveHttpUrl(raw, baseUrl, decodeEntities) {
  if (raw == null) return null;
  let v = String(raw).trim();
  if (!v || v.charAt(0) === "#") return null;
  if (decodeEntities) v = decodeHtmlEntities(v);
  if (!v || v.charAt(0) === "#" || isIgnoredScheme(v)) return null;
  try {
    const u = new URL(v, baseUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.href;
  } catch (e) {
    return null;
  }
}

function proxyUrl(kindPath, absUrl) {
  const hashPos = absUrl.indexOf("#");
  const noHash = hashPos >= 0 ? absUrl.slice(0, hashPos) : absUrl;
  const hash = hashPos >= 0 ? absUrl.slice(hashPos) : "";
  return kindPath + "?url=" + encodeURIComponent(noHash) + hash;
}

function pageUrlFor(abs) {
  return proxyUrl(PAGE_PATH, abs);
}
function assetUrlFor(abs) {
  return proxyUrl(ASSET_PATH, abs);
}
// フォームの action はパスに上流 URL を base64url で埋め込む。
// (GET フォームは action のクエリ文字列をブラウザがフォームデータで置き換えてしまうため、
//  ?url=... 形式だと送信先 URL が消えてしまう)
function encodeSubmitTarget(abs) {
  const noHash = String(abs).split("#")[0];
  return Buffer.from(noHash, "utf8").toString("base64url");
}
function decodeSubmitTarget(value) {
  try {
    const s = String(value || "");
    if (!s || !/^[A-Za-z0-9_-]+$/.test(s)) return null;
    const out = Buffer.from(s, "base64url").toString("utf8");
    return out || null;
  } catch (e) {
    return null;
  }
}
function submitUrlFor(abs) {
  return SUBMIT_PATH + "/t/" + encodeSubmitTarget(abs);
}
function b64urlClient(s) {
  return (
    "try{btoa(unescape(encodeURIComponent(s))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'')}catch(e){return ''}"
  );
}

function rewriteSrcset(value, baseUrl) {
  const s = String(value || "").trim();
  if (!s) return value;
  const out = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    while (i < n && /[\s,]/.test(s[i])) i++;
    if (i >= n) break;
    let url = "";
    while (i < n && !/\s/.test(s[i])) url += s[i++];
    let hadTrailingComma = false;
    while (url.endsWith(",")) {
      url = url.slice(0, -1);
      hadTrailingComma = true;
    }
    let descriptor = "";
    if (!hadTrailingComma) {
      while (i < n && s[i] !== ",") descriptor += s[i++];
      if (i < n && s[i] === ",") i++;
    }
    descriptor = descriptor.trim();
    const abs = resolveHttpUrl(url, baseUrl, true);
    const finalUrl = abs ? assetUrlFor(abs) : url;
    out.push(finalUrl + (descriptor ? " " + descriptor : ""));
  }
  return out.join(", ");
}

/**
 * CSS 中の url(...) と @import をプロキシ経由に書き換える。
 */
function rewriteCss(css, baseUrl) {
  if (typeof css !== "string" || !css) return css;
  let out = css.replace(/@import\s+(?:"([^"]+)"|'([^']+)')/gi, (m, d, s) => {
    const raw = d !== undefined ? d : s;
    const abs = resolveHttpUrl(raw, baseUrl, false);
    if (!abs) return m;
    return '@import url("' + assetUrlFor(abs) + '")';
  });
  out = out.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/gi, (m, d, s, u) => {
    const raw = (d !== undefined ? d : s !== undefined ? s : u) || "";
    const trimmed = raw.trim();
    if (!trimmed || trimmed.charAt(0) === "#" || isIgnoredScheme(trimmed)) return m;
    const abs = resolveHttpUrl(trimmed, baseUrl, false);
    if (!abs) return m;
    return 'url("' + assetUrlFor(abs) + '")';
  });
  return out;
}

const LINK_ASSET_RELS = new Set([
  "stylesheet",
  "icon",
  "apple-touch-icon",
  "apple-touch-icon-precomposed",
  "mask-icon",
  "preload",
  "modulepreload",
  "prefetch",
  "manifest",
  "prerender",
]);

const ATTR_RE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function getRawAttr(attrsRaw, name) {
  const re = new RegExp(
    "(?:^|\\s)" +
      name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
      "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s\"'=<>`]+))",
    "i"
  );
  const m = re.exec(attrsRaw);
  if (!m) return undefined;
  return decodeHtmlEntities(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);
}

function rewriteMetaRefresh(value, baseUrl) {
  const m = /^(\s*[\d.]+\s*;\s*url\s*=\s*)(['"]?)([\s\S]*?)\2\s*$/i.exec(String(value || ""));
  if (!m) return undefined;
  const abs = resolveHttpUrl(m[3], baseUrl, false);
  if (!abs) return undefined;
  return m[1] + pageUrlFor(abs);
}

/**
 * 1 つの開始タグ (<a ...> や <img ...>) の属性を書き換える。
 */
function rewriteTag(rawTag, baseUrl) {
  const m = /^<([a-zA-Z][\w:-]*)([\s\S]*?)(\/?)>$/.exec(rawTag);
  if (!m) return rawTag;
  const tag = m[1].toLowerCase();
  const attrsRaw = m[2];
  const selfClose = m[3] || "";

  // <base> は URL 解決に使ったので、ブラウザ側には残さない
  if (tag === "base") return "";

  const httpEquiv = tag === "meta" ? (getRawAttr(attrsRaw, "http-equiv") || "").toLowerCase() : "";
  if (tag === "meta" && (httpEquiv === "content-security-policy" || httpEquiv === "content-security-policy-report-only")) {
    return "";
  }
  const rel = tag === "link" ? (getRawAttr(attrsRaw, "rel") || "").toLowerCase() : "";
  const relTokens = rel ? rel.split(/\s+/) : [];

  let changed = false;

  let newAttrs = attrsRaw.replace(ATTR_RE, (raw, name, dq, sq, uq) => {
    const lower = name.toLowerCase();
    const val = dq !== undefined ? dq : sq !== undefined ? sq : uq;
    if (val === undefined) return raw;

    let next;

    if (lower === "integrity") {
      // 書き換え後のファイルとハッシュが合わなくなるので削除
      changed = true;
      return "";
    }

    if (lower === "style") {
      next = rewriteCss(val, baseUrl);
      if (next === val) return raw;
    } else if (lower === "srcset" || lower === "imagesrcset") {
      next = rewriteSrcset(val, baseUrl);
      if (next === val) return raw;
    } else if (lower === "href" || lower === "xlink:href") {
      const resolved = resolveHttpUrl(val, baseUrl, true);
      if (!resolved) return raw;
      if (tag === "a" || tag === "area") next = pageUrlFor(resolved);
      else if (tag === "link") {
        if (!relTokens.some((r) => LINK_ASSET_RELS.has(r))) return raw;
        next = assetUrlFor(resolved);
      } else if (tag === "iframe" || tag === "frame") next = pageUrlFor(resolved);
      else if (tag === "use" || tag === "image" || tag === "feimage") next = assetUrlFor(resolved);
      else return raw;
    } else if (lower === "src") {
      const resolved = resolveHttpUrl(val, baseUrl, true);
      if (!resolved) return raw;
      if (tag === "iframe" || tag === "frame") next = pageUrlFor(resolved);
      else if (["script", "img", "embed", "audio", "video", "source", "track", "input"].includes(tag)) {
        next = assetUrlFor(resolved);
      } else return raw;
    } else if (lower === "poster" && tag === "video") {
      const resolved = resolveHttpUrl(val, baseUrl, true);
      if (!resolved) return raw;
      next = assetUrlFor(resolved);
    } else if (lower === "data" && tag === "object") {
      const resolved = resolveHttpUrl(val, baseUrl, true);
      if (!resolved) return raw;
      next = assetUrlFor(resolved);
    } else if (lower === "background" && ["body", "table", "td", "th", "tr"].includes(tag)) {
      const resolved = resolveHttpUrl(val, baseUrl, true);
      if (!resolved) return raw;
      next = assetUrlFor(resolved);
    } else if (lower === "action" && tag === "form") {
      const method = (getRawAttr(attrsRaw, "method") || "get").toLowerCase();
      if (method === "dialog") return raw;
      const resolved = resolveHttpUrl(val, baseUrl, true);
      next = submitUrlFor(resolved || baseUrl);
    } else if (lower === "formaction" && (tag === "button" || tag === "input")) {
      const resolved = resolveHttpUrl(val, baseUrl, true);
      next = submitUrlFor(resolved || baseUrl);
    } else if (lower === "manifest" && tag === "html") {
      const resolved = resolveHttpUrl(val, baseUrl, true);
      if (!resolved) return raw;
      next = assetUrlFor(resolved);
    } else if (lower === "charset" && tag === "meta") {
      // 出力は常に UTF-8 に変換する
      if (val.toLowerCase() === "utf-8") return raw;
      next = "utf-8";
    } else if (lower === "content" && tag === "meta") {
      if (httpEquiv === "refresh") {
        const refreshed = rewriteMetaRefresh(val, baseUrl);
        if (refreshed === undefined || refreshed === val) return raw;
        next = refreshed;
      } else if (httpEquiv === "content-type") {
        const replaced = val.replace(/(charset\s*=\s*)[^;"'\s]+/i, "$1utf-8");
        if (replaced === val) return raw;
        next = replaced;
      } else return raw;
    } else {
      return raw;
    }

    if (next === undefined || next === raw) return raw;
    changed = true;
    return " " + name + '="' + escapeAttrValue(next) + '"';
  });

  // action 属性がないフォームは、現在のページ (解決済みの baseUrl) へ送信する
  if (tag === "form" && getRawAttr(attrsRaw, "action") === undefined) {
    const method = (getRawAttr(attrsRaw, "method") || "get").toLowerCase();
    if (method !== "dialog") {
      newAttrs += ' action="' + escapeAttrValue(submitUrlFor(baseUrl)) + '"';
      changed = true;
    }
  }

  if (!changed) return rawTag;
  return "<" + m[1] + newAttrs + selfClose + ">";
}

/**
 * プロキシしたページ内で動く小さなシム。
 * 上流の JS が相対 URL で fetch / XHR / 遷移しようとしても
 * /tools/pro/utopia/... 経由になるように補正し、現在の上流 URL を親フレームへ通知する。
 */
function buildClientShim(baseUrl) {
  return (
    '<script id="utopia-shim">(function(){' +
    "var BASE=" + encodeJsonForScript(baseUrl) + ";" +
    "var PREFIX=" + encodeJsonForScript(BASE_PATH) + ";" +
    "var PAGE=" + encodeJsonForScript(PAGE_PATH) + ";" +
    "var ASSET=" + encodeJsonForScript(ASSET_PATH) + ";" +
    "var SUBMIT=" + encodeJsonForScript(SUBMIT_PATH) + ";" +
    `
  function absUrl(u, base) {
    try { return new URL(String(u), base || window.__utopiaUrl || BASE).href; } catch (e) { return null; }
  }
  function toProxy(kind, u, base) {
    var a = absUrl(u, base);
    if (!a) return u;
    try {
      var loc = new URL(a);
      if (loc.protocol !== "http:" && loc.protocol !== "https:") return u;
      if (loc.origin === location.origin && loc.pathname.indexOf(PREFIX + "/") === 0) return u;
      var i = a.indexOf("#");
      var hash = i >= 0 ? a.slice(i) : "";
      var raw = i >= 0 ? a.slice(0, i) : a;
      return kind + "?url=" + encodeURIComponent(raw) + hash;
    } catch (e) { return u; }
  }
  function toSubmit(u, base) {
    var a = absUrl(u, base);
    if (!a) return u;
    try {
      var loc = new URL(a);
      if (loc.protocol !== "http:" && loc.protocol !== "https:") return u;
      if (loc.origin === location.origin && loc.pathname.indexOf(PREFIX + "/") === 0) return u;
      var raw = a.split("#")[0];
      var enc = typeof btoa === "function" ? ${b64urlClient("raw")} : "";
      return enc ? SUBMIT + "/t/" + enc : SUBMIT + "?url=" + encodeURIComponent(raw);
    } catch (e) { return u; }
  }
  window.__utopiaUrl = BASE;
  function notify() {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ __utopia: true, url: window.__utopiaUrl || BASE }, location.origin);
      }
    } catch (e) {}
  }
  notify();
  try {
    var origFetch = window.fetch;
    if (origFetch) {
      window.fetch = function (input, init) {
        try {
          var isStr = typeof input === "string";
          var u = isStr ? input : (input && input.url ? input.url : String(input));
          if (u && !/^(?:data:|blob:|about:)/i.test(u)) {
            var a = absUrl(u);
            var p = a ? toProxy(ASSET, a) : u;
            if (p !== u && p.indexOf(ASSET + "?url=") === 0) {
              if (isStr) input = p;
              else if (typeof URL !== "undefined" && input instanceof URL) input = p;
              else if (typeof Request !== "undefined" && input instanceof Request) {
                try { input = new Request(p, input); } catch (e2) { input = p; }
              } else input = p;
            }
          }
        } catch (e) {}
        return arguments.length > 1 ? origFetch.call(this, input, init) : origFetch.call(this, input);
      };
    }
    var origOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      try {
        var a = absUrl(url);
        var p = a ? toProxy(ASSET, a) : url;
        if (typeof p === "string" && p.indexOf(ASSET + "?url=") === 0) arguments[1] = p;
      } catch (e) {}
      return origOpen.apply(this, arguments);
    };
    ["pushState", "replaceState"].forEach(function (name) {
      var orig = history[name];
      if (typeof orig !== "function") return;
      history[name] = function (state, title, url) {
        try {
          if (url !== undefined && url !== null && url !== "") {
            var s = String(url);
            if (s.charAt(0) === "#") {
              window.__utopiaUrl = (window.__utopiaUrl || BASE).split("#")[0] + s;
              var rh = orig.apply(history, arguments);
              notify();
              return rh;
            }
            var a = absUrl(s);
            if (a) {
              window.__utopiaUrl = a;
              arguments[2] = toProxy(PAGE, a);
            }
          }
          var r = orig.apply(history, arguments);
          notify();
          return r;
        } catch (e) { return orig.apply(history, arguments); }
      };
    });
    document.addEventListener("click", function (e) {
      try {
        var el = e.target;
        while (el && el !== document && el.nodeType === 1 && el.tagName !== "A" && el.tagName !== "AREA") el = el.parentNode;
        if (!el || el.nodeType !== 1 || !el.getAttribute) return;
        var href = el.getAttribute("href");
        if (!href || href.charAt(0) === "#" || /^(?:javascript|mailto|tel|data|blob|about):/i.test(href)) return;
        var loc = new URL(el.href, location.href);
        if (loc.origin === location.origin && loc.pathname.indexOf(PREFIX + "/") !== 0) {
          el.setAttribute("href", toProxy(PAGE, absUrl(href)));
        }
      } catch (err) {}
    }, true);
    document.addEventListener("submit", function (e) {
      try {
        var f = e.target;
        if (!f || f.tagName !== "FORM") return;
        var m = (f.getAttribute("method") || "get").toLowerCase();
        if (m === "dialog") return;
        var raw = f.getAttribute("action");
        // action が未指定・空なら現在の上流 URL が送信先
        var resolved = raw ? absUrl(raw, window.__utopiaUrl || BASE) : (window.__utopiaUrl || BASE);
        if (!resolved) return;
        var lu = new URL(resolved);
        if (lu.protocol !== "http:" && lu.protocol !== "https:") return;
        if (lu.origin === location.origin && lu.pathname.indexOf(PREFIX + "/") === 0) return;
        f.setAttribute("action", toSubmit(resolved));
      } catch (err) {}
    }, true);
    var origWinOpen = window.open;
    if (typeof origWinOpen === "function") {
      window.open = function (url) {
        try {
          var args = Array.prototype.slice.call(arguments);
          if (typeof url === "string" && url && !/^(?:about:|javascript:|data:|blob:)/i.test(url)) {
            args[0] = toProxy(PAGE, url);
          }
          return origWinOpen.apply(window, args);
        } catch (e) { return origWinOpen.apply(window, arguments); }
      };
    }
  } catch (e) {}
  function reportUrl() { notify(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", reportUrl);
  else reportUrl();
  window.addEventListener("load", reportUrl);
  window.addEventListener("message", function (ev) {
    if (ev.source === window.parent && ev.data && ev.data.__utopiaPing) notify();
  });
})();</script>`
  );
}

const HTML_TOKEN_RE =
  /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>|<textarea\b[^>]*>[\s\S]*?<\/textarea\s*>|<title\b[^>]*>[\s\S]*?<\/title\s*>|<[a-zA-Z][^>]*>/gi;

/**
 * HTML をプロキシ用に書き換える。docUrl はこのページの最終的な上流 URL。
 */
function rewriteHtml(html, docUrl, options) {
  if (typeof html !== "string" || !html) return html;

  // <base href> があれば URL 解決の基準に使う (タグ自体は rewriteTag で取り除く)
  let base = docUrl;
  const baseMatch = /<base\b[^>]*>/i.exec(html);
  if (baseMatch) {
    const hm = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(baseMatch[0]);
    if (hm) {
      const raw = hm[1] !== undefined ? hm[1] : hm[2] !== undefined ? hm[2] : hm[3];
      const abs = resolveHttpUrl(raw, docUrl, true);
      if (abs) base = abs;
    }
  }

  let out = html.replace(HTML_TOKEN_RE, (token) => {
    if (token.slice(0, 4) === "<!--") return token;
    const head = token.slice(0, 8).toLowerCase();
    const gt = token.indexOf(">");
    if (gt < 0) return token;

    if (head.indexOf("<script") === 0) {
      return rewriteTag(token.slice(0, gt + 1), base) + token.slice(gt + 1);
    }
    if (head.indexOf("<style") === 0) {
      const open = token.slice(0, gt + 1);
      const rest = token.slice(gt + 1);
      const closeMatch = /<\/style\s*>$/i.exec(rest);
      const inner = closeMatch ? rest.slice(0, closeMatch.index) : rest;
      const close = closeMatch ? closeMatch[0] : "";
      return rewriteTag(open, base) + rewriteCss(inner, base) + close;
    }
    if (/^<(?:textarea|title)\b/i.test(token)) {
      return rewriteTag(token.slice(0, gt + 1), base) + token.slice(gt + 1);
    }
    return rewriteTag(token, base);
  });

  // シムを </head> の直前 (なければ <body> 直後、それもなければ先頭) に注入。
  // 上流のJavaScriptを無効にする safe mode では、CSP(script-src 'none')と
  // 衝突する自分のシムまで注入しない。リンク・フォームはサーバー側で書き換える。
  if (!options || options.includeShim !== false) {
    const shim = buildClientShim(docUrl);
    if (/<\/head\s*>/i.test(out)) {
      out = out.replace(/<\/head\s*>/i, () => shim + "</head>");
    } else if (/<body\b[^>]*>/i.test(out)) {
      out = out.replace(/<body\b[^>]*>/i, (m) => m + shim);
    } else {
      out = shim + out;
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// 文字コード
// ---------------------------------------------------------------------------

function normalizeCharset(cs) {
  if (!cs) return "utf-8";
  const s = String(cs).trim().toLowerCase().replace(/^["']|["']$/g, "");
  if (s === "utf8" || s === "utf-8" || s === "us-ascii" || s === "ascii") return "utf-8";
  return s;
}

function getCharset(contentType, buf) {
  const m = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(contentType || "");
  if (m) return normalizeCharset(m[1]);
  if (buf && buf.length) {
    const head = buf.slice(0, 4096).toString("latin1");
    const meta = /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9._-]+)/i.exec(head);
    if (meta) return normalizeCharset(meta[1]);
  }
  return "utf-8";
}

function decodeBuffer(buf, charset) {
  const cs = normalizeCharset(charset);
  if (cs === "utf-8") return new TextDecoder("utf-8").decode(buf);
  try {
    return new TextDecoder(cs).decode(buf);
  } catch (e) {
    return new TextDecoder("utf-8").decode(buf);
  }
}

// ---------------------------------------------------------------------------
// 上流へのリクエスト
// ---------------------------------------------------------------------------

/**
 * 上流から取得する。リダイレクトは 1 ホップずつ検証しながら追従する。
 * 戻り値: { response, finalUrl }
 */
async function upstreamFetch(initialUrl, opts) {
  const options = opts || {};
  const jar = options.jar || null;
  let currentUrl = initialUrl;
  let method = String(options.method || "GET").toUpperCase();
  let body = options.body != null ? options.body : undefined;
  let contentType = options.contentType || null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicUrl(currentUrl);

    const headers = {
      "user-agent": DEFAULT_UA,
      accept: options.accept || "*/*",
      "accept-language": "ja,en-US;q=0.9,en;q=0.8",
      referer: options.referer || currentUrl,
    };
    if (contentType) headers["content-type"] = contentType;
    if (options.range) headers["range"] = options.range;
    if (jar) {
      try {
        const cookie = jar.getCookieHeader(new URL(currentUrl));
        if (cookie) headers["cookie"] = cookie;
      } catch (e) {
        /* noop */
      }
    }

    const fetchOpts = {
      method,
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      dispatcher: safeDispatcher,
    };
    if (body !== undefined && method !== "GET" && method !== "HEAD") {
      fetchOpts.body = body;
    }

    let resp;
    try {
      resp = await undici.fetch(currentUrl, fetchOpts);
    } catch (err) {
      const cause = err && err.cause;
      const detail = cause && (cause.code || cause.message);
      if (err && (err.name === "TimeoutError" || err.name === "AbortError")) {
        throw new UtopiaError("上流サーバーの応答がタイムアウトしました。", 504);
      }
      throw new UtopiaError("上流サーバーに接続できませんでした" + (detail ? " (" + detail + ")" : ""), 502);
    }

    if (jar && typeof resp.headers.getSetCookie === "function") {
      try {
        jar.store(currentUrl, resp.headers.getSetCookie());
      } catch (e) {
        /* noop */
      }
    }

    const location = resp.headers.get("location");
    if (location && REDIRECT_STATUSES.has(resp.status)) {
      let nextUrl;
      try {
        nextUrl = new URL(location, currentUrl).href;
      } catch (e) {
        return { response: resp, finalUrl: currentUrl };
      }
      // 使わない本文を消費してから次へ
      try {
        await resp.arrayBuffer();
      } catch (e) {
        /* noop */
      }
      if (resp.status === 303 || ((resp.status === 301 || resp.status === 302) && method === "POST")) {
        method = "GET";
        body = undefined;
        contentType = null;
      }
      currentUrl = nextUrl;
      continue;
    }

    return { response: resp, finalUrl: currentUrl };
  }

  throw new UtopiaError("リダイレクトが多すぎます。", 502);
}

async function readBodyLimited(resp, limit) {
  if (!resp.body) return Buffer.alloc(0);
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      try {
        await reader.cancel();
      } catch (e) {
        /* noop */
      }
      throw new UtopiaError("応答が大きすぎるため表示できません。", 502);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

const STRIP_RESPONSE_HEADERS = new Set([
  "set-cookie",
  "set-cookie2",
  "content-security-policy",
  "content-security-policy-report-only",
  "x-frame-options",
  "cross-origin-opener-policy",
  "cross-origin-embedder-policy",
  "cross-origin-resource-policy",
  "strict-transport-security",
  "public-key-pins",
  "expect-ct",
  "permissions-policy",
  "report-to",
  "nel",
  "clear-site-data",
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "alt-svc",
  "link",
  "refresh",
  "etag",
  "last-modified",
  "www-authenticate",
  "proxy-authenticate",
]);

function applyUpstreamHeaders(upstream, res, opts) {
  const options = opts || {};
  for (const [name, value] of upstream.headers) {
    const lower = name.toLowerCase();
    if (STRIP_RESPONSE_HEADERS.has(lower)) continue;
    if (lower === "content-type" || lower === "cache-control") continue;
    try {
      res.setHeader(name, value);
    } catch (e) {
      /* noop */
    }
  }

  const ct = options.contentType || upstream.headers.get("content-type") || "application/octet-stream";
  res.setHeader("Content-Type", ct);

  if (options.cacheControl) {
    res.setHeader("Cache-Control", options.cacheControl);
    return;
  }
  let cc = upstream.headers.get("cache-control") || "private, max-age=60";
  cc = cc.replace(/\bpublic\b/gi, "private").replace(/\bs-maxage=[^,]*/gi, "");
  if (!/\bprivate\b/i.test(cc) && !/\bno-store\b/i.test(cc)) cc = "private, " + cc;
  res.setHeader("Cache-Control", cc);
}

async function sendErrorPage(res, status, message) {
  if (res.headersSent) {
    try {
      res.end();
    } catch (e) {
      /* noop */
    }
    return;
  }
  const code = Number(status) || 502;
  const html =
    '<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    "<title>Utopia Proxy - ページを表示できません</title>" +
    "<style>" +
    "html,body{margin:0;padding:0;background:#111;color:#e8eaed;font-family:'Segoe UI',Roboto,'Hiragino Kaku Gothic ProN',Meiryo,sans-serif;}" +
    ".wrap{max-width:640px;margin:0 auto;padding:64px 24px;}" +
    ".badge{display:inline-block;padding:4px 10px;border-radius:999px;background:#2a1f1f;color:#ff8a65;font-size:12px;font-weight:700;letter-spacing:.06em;}" +
    "h1{font-size:22px;margin:16px 0 8px;}" +
    "p{line-height:1.7;color:#bdc1c6;font-size:14px;word-break:break-word;}" +
    ".hint{margin-top:20px;padding:12px 14px;border-radius:8px;background:#1b1d20;border:1px solid #303134;color:#9aa0a6;font-size:13px;}" +
    "</style></head><body><div class=\"wrap\"><span class=\"badge\">ERROR " +
    escapeHtml(code) +
    "</span><h1>ページを表示できません</h1><p>" +
    escapeHtml(message || "取得に失敗しました。") +
    "</p><p class=\"hint\">URL が正しいか確認してください。プライベートなネットワーク (localhost など) へのアクセスは禁止されています。</p></div></body></html>";
  res.status(code);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store");
  res.send(html);
}

/**
 * 書き換え不要な上流応答をそのままストリーム転送する。
 */
async function pipeUpstreamResponse(res, upstream, opts) {
  const options = opts || {};
  res.status(upstream.status);
  applyUpstreamHeaders(upstream, res, options);
  res.removeHeader("content-length");

  if (options.method === "HEAD" || upstream.status === 204 || upstream.status === 304 || !upstream.body) {
    res.end();
    return;
  }

  const nodeStream = Readable.fromWeb(upstream.body);
  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    nodeStream.on("error", () => {
      try {
        res.destroy();
      } catch (e) {
        /* noop */
      }
      done();
    });
    res.on("close", () => {
      try {
        nodeStream.destroy();
      } catch (e) {
        /* noop */
      }
      done();
    });
    nodeStream.on("end", done);
    nodeStream.pipe(res);
  });
}

function isHtmlContentType(ct) {
  const s = String(ct || "").toLowerCase();
  return s.includes("text/html") || s.includes("application/xhtml+xml");
}

function isCssContentType(ct) {
  return String(ct || "").toLowerCase().includes("text/css");
}

// ---------------------------------------------------------------------------
// フォーム送信の本文組み立て
// ---------------------------------------------------------------------------

function serializeFormData(obj) {
  const out = new URLSearchParams();
  const add = (key, val) => {
    if (val === undefined || val === null) return;
    if (Array.isArray(val)) {
      for (const v of val) add(key, v);
      return;
    }
    if (typeof val === "object") {
      for (const [k, v] of Object.entries(val)) add(key + "[" + k + "]", v);
      return;
    }
    out.append(key, String(val));
  };
  if (obj && typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) add(k, v);
  }
  return out.toString();
}

/**
 * ブラウザから来たリクエストの本文を上流へ送れる形にまとめる。
 * body-parser が処理済みの JSON / urlencoded は再シリアライズし、
 * それ以外 (multipart など) は生ストリームを読み切って Buffer にする。
 */
async function extractRequestBody(req) {
  const method = String(req.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") return { body: undefined, contentType: null };

  const ctRaw = String(req.headers["content-type"] || "");
  const ct = ctRaw.split(";")[0].trim().toLowerCase();

  if (ct === "application/x-www-form-urlencoded") {
    const data = req.body && typeof req.body === "object" ? serializeFormData(req.body) : "";
    return { body: Buffer.from(data, "utf8"), contentType: "application/x-www-form-urlencoded" };
  }
  if (ct === "application/json" || ct.endsWith("+json")) {
    let json = "{}";
    if (req.body !== undefined) {
      try {
        json = JSON.stringify(req.body);
      } catch (e) {
        json = "{}";
      }
    }
    return { body: Buffer.from(json, "utf8"), contentType: "application/json" };
  }

  if (req.readableEnded) return { body: undefined, contentType: ctRaw || null };
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += b.length;
    if (total > MAX_UPLOAD_BYTES) throw new UtopiaError("送信データが大きすぎます。", 413);
    chunks.push(b);
  }
  const buf = Buffer.concat(chunks, total);
  return { body: buf.length ? buf : undefined, contentType: ctRaw || null };
}

function upstreamReferer(req) {
  const ref = req.headers.referer;
  if (!ref) return null;
  try {
    const u = new URL(ref);
    const host = req.headers.host;
    if (u.host !== host) return null;
    const target = u.searchParams.get("url");
    if (target && /^https?:\/\//i.test(target)) return target;
  } catch (e) {
    /* noop */
  }
  return null;
}

// ---------------------------------------------------------------------------
// 上流のアクティブコンテンツ制御
// ---------------------------------------------------------------------------

// 既定(UTOPIA_PROXY=on)では上流スクリプトを実行しない。
// 同一オリジンで動くため、上流JSをそのまま実行するとログイン後のAPIやCookieを扱えてしまう。
// 明示的に UTOPIA_PROXY=on-unsafe を設定したときだけ実行を許可する。
function allowUpstreamScripts(env = process.env) {
  return String((env || process.env).UTOPIA_PROXY || "").trim().toLowerCase() === "on-unsafe";
}

function stripActiveContent(html) {
  return String(html || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<script\b[^>]*\/?>/gi, "")
    .replace(/<(?:iframe|frame|object|embed|applet)\b[^>]*>[\s\S]*?<\/(?:iframe|frame|object|embed|applet)\s*>/gi, "")
    .replace(/<(?:iframe|frame|object|embed|applet)\b[^>]*\/?>/gi, "")
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

function sendProxiedHtml(res, status, html, finalUrl, env) {
  const scriptsAllowed = allowUpstreamScripts(env);
  const src = scriptsAllowed ? html : stripActiveContent(html);
  const out = rewriteHtml(src, finalUrl, { includeShim: scriptsAllowed });
  res.status(status);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store");
  if (!scriptsAllowed) {
    res.setHeader("Content-Security-Policy", "script-src 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'");
  }
  res.send(Buffer.from(out, "utf8"));
}

// ---------------------------------------------------------------------------
// ルーター
// ---------------------------------------------------------------------------

const router = express.Router();

router.get("/health", (req, res) => {
  res.json({ ok: true, service: "utopia" });
});

router.get("/", (req, res) => {
  res.redirect(302, BASE_PATH + "/view");
});

// 外側の画面 (アドレスバー + iframe)
router.get("/view", (req, res) => {
  const rawUrl = typeof req.query.url === "string" ? req.query.url.trim() : "";
  let targetUrl = "";
  let error = false;
  let errorMessage = null;

  if (rawUrl) {
    try {
      targetUrl = normalizeInputUrl(rawUrl).href;
    } catch (err) {
      error = true;
      errorMessage = err.message;
      targetUrl = rawUrl;
    }
  }

  getJar(req, res);
  res.set("Cache-Control", "private, no-store");
  res.render("tools/pro/utopia", {
    targetUrl,
    initialLoad: Boolean(rawUrl && !error),
    error,
    errorMessage,
  });
});

// プロキシしたページ本体
router.get("/page", wrap(async (req, res) => {
  let target;
  try {
    target = normalizeInputUrl(req.query.url);
  } catch (err) {
    return sendErrorPage(res, err.status || 400, err.message);
  }

  const jar = getJar(req, res);
  res.set("Cache-Control", "private, no-store");

  try {
    const result = await upstreamFetch(target.href, {
      method: "GET",
      accept: req.headers["accept"] || "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      referer: upstreamReferer(req),
      jar,
    });
    const upstream = result.response;
    const ct = upstream.headers.get("content-type") || "";

    if (isHtmlContentType(ct)) {
      const buf = await readBodyLimited(upstream, MAX_HTML_BYTES);
      const html = decodeBuffer(buf, getCharset(ct, buf));
      return sendProxiedHtml(res, upstream.status, html, result.finalUrl);
    }

    await pipeUpstreamResponse(res, upstream, { method: "GET", cacheControl: "private, max-age=120" });
  } catch (err) {
    console.error("[utopia] page error:", target.href, err && err.message ? err.message : err);
    return sendErrorPage(res, (err && err.status) || 502, err && err.message ? err.message : "取得に失敗しました。");
  }
}));

// フォーム送信の中継 (GET はクエリを上流 URL に足し、POST は本文を転送する)
// 送信先 URL は /submit/t/<base64url> (推奨) または /submit?url=<encoded> (旧形式) で受け取る。
async function handleSubmit(req, res) {
  res.set("Cache-Control", "private, no-store");
  let baseTarget;
  const pathTargetRaw = req.params && req.params.target;
  try {
    if (pathTargetRaw) {
      const decoded = decodeSubmitTarget(pathTargetRaw);
      if (!decoded) throw new UtopiaError("無効な URL です。", 400);
      baseTarget = normalizeInputUrl(decoded);
    } else {
      baseTarget = normalizeInputUrl(req.query.url);
    }
  } catch (err) {
    return sendErrorPage(res, err.status || 400, err.message);
  }

  const jar = getJar(req, res);
  const method = req.method.toUpperCase();

  try {
    let targetUrl = baseTarget.href;
    let body = undefined;
    let contentType = null;

    if (method === "GET" || method === "HEAD") {
      // GET フォーム: クエリを上流 URL に足す。
      // ?url= 形式のときだけ、プロキシ自身の url パラメータを除く。
      const qIndex = req.url.indexOf("?");
      if (qIndex >= 0) {
        const params = new URLSearchParams(req.url.slice(qIndex + 1));
        if (!pathTargetRaw) params.delete("url");
        if ([...params.keys()].length) {
          const u = new URL(targetUrl);
          for (const [k, v] of params) u.searchParams.append(k, v);
          targetUrl = u.href;
        }
      }
    } else {
      const extracted = await extractRequestBody(req);
      body = extracted.body;
      contentType = extracted.contentType;
    }

    const result = await upstreamFetch(targetUrl, {
      method,
      body,
      contentType,
      accept: req.headers["accept"] || "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      referer: upstreamReferer(req) || baseTarget.href,
      jar,
    });
    const upstream = result.response;
    const ct = upstream.headers.get("content-type") || "";

    if (isHtmlContentType(ct)) {
      const buf = await readBodyLimited(upstream, MAX_HTML_BYTES);
      const html = decodeBuffer(buf, getCharset(ct, buf));
      return sendProxiedHtml(res, upstream.status, html, result.finalUrl);
    }

    await pipeUpstreamResponse(res, upstream, { method, cacheControl: "private, max-age=60" });
  } catch (err) {
    console.error("[utopia] submit error:", baseTarget.href, err && err.message ? err.message : err);
    return sendErrorPage(res, (err && err.status) || 502, err && err.message ? err.message : "送信に失敗しました。");
  }
}
const submitHandler = wrap(handleSubmit);
router.all("/submit", submitHandler);
router.all("/submit/t/:target", submitHandler);
// 旧ルート互換
router.all("/form", submitHandler);

// 画像・CSS・JS・フォントなどのサブリソース
router.all("/asset", wrap(async (req, res) => {
  let target;
  try {
    target = normalizeInputUrl(req.query.url);
  } catch (err) {
    res.status(err.status || 400);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "private, no-store");
    return res.send(err.message);
  }

  const method = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(req.method.toUpperCase())
    ? req.method.toUpperCase()
    : "GET";
  const jar = getJar(req, res);

  try {
    let body = undefined;
    let contentType = null;
    if (method !== "GET" && method !== "HEAD") {
      const extracted = await extractRequestBody(req);
      body = extracted.body;
      contentType = extracted.contentType;
    }

    const result = await upstreamFetch(target.href, {
      method,
      body,
      contentType,
      accept: req.headers["accept"] || "*/*",
      range: req.headers["range"],
      referer: upstreamReferer(req) || target.href,
      jar,
    });
    const upstream = result.response;
    const ct = upstream.headers.get("content-type") || "";

    if (isCssContentType(ct)) {
      const buf = await readBodyLimited(upstream, MAX_CSS_BYTES);
      const css = decodeBuffer(buf, getCharset(ct, buf));
      const out = rewriteCss(css, result.finalUrl);
      const outBuf = Buffer.from(out, "utf8");
      res.status(upstream.status);
      applyUpstreamHeaders(upstream, res, {
        contentType: "text/css; charset=utf-8",
        cacheControl: "private, max-age=300",
      });
      res.setHeader("Content-Length", String(outBuf.length));
      return res.end(method === "HEAD" ? undefined : outBuf);
    }

    if (isHtmlContentType(ct)) {
      const buf = await readBodyLimited(upstream, MAX_HTML_BYTES);
      const html = decodeBuffer(buf, getCharset(ct, buf));
      return sendProxiedHtml(res, upstream.status, html, result.finalUrl);
    }

    await pipeUpstreamResponse(res, upstream, { method });
  } catch (err) {
    console.error("[utopia] asset error:", target.href, err && err.message ? err.message : err);
    if (!res.headersSent) {
      res.status((err && err.status) || 502);
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Cache-Control", "private, no-store");
    }
    res.end(method === "HEAD" ? undefined : "Utopia Proxy: " + (err && err.message ? err.message : "asset fetch failed"));
  }
}));

module.exports = {
  router,
  // テスト用
  BASE_PATH,
  PAGE_PATH,
  ASSET_PATH,
  SUBMIT_PATH,
  rewriteHtml,
  rewriteCss,
  rewriteSrcset,
  sendProxiedHtml,
  stripActiveContent,
  allowUpstreamScripts,
  safeUndiciLookup,
  normalizeInputUrl,
  assertPublicUrl,
  isBlockedIp,
  isBlockedHostname,
  CookieJar,
};
