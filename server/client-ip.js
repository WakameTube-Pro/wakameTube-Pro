"use strict";
// クライアントIPと HTTPS 判定を、なりすましにくい情報だけから決める部品。
//
// Express の `trust proxy = 1` は、プロキシ1段だけを信用する単純な設定で、
// 複数プロキシのチェーンを安全に扱えないため使わない。
// ここでは proxy-addr と同じ、右から信用できるプロキシをたどる方法を使う。
// 信用できる経路だけが転送ヘッダを使える。
//
// 既定で信用するのはループバック・リンクローカル・プライベートIP。Render/Railway/
// Koyeb などのプロキシがこの範囲から接続する場合に有効。公開IPのプロキシを使う環境は
// TRUST_PROXY_IPS にそのIPまたはCIDRを指定する(指定したときは既定範囲を置き換える)。
const net = require("net");
const proxyaddr = require("proxy-addr");

const DEFAULT_TRUST = ["loopback", "linklocal", "uniquelocal"];

function normalizeIp(value) {
  let s = String(value == null ? "" : value).trim();
  if (!s) return "";
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  const v4mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(s);
  if (v4mapped) s = v4mapped[1];
  return s;
}

function validIp(value) {
  const s = normalizeIp(value);
  return net.isIP(s) ? s : "";
}

function trustSetting(env) {
  const raw = String((env || process.env).TRUST_PROXY_IPS || "").trim();
  if (!raw) return DEFAULT_TRUST.slice();
  const list = raw.split(",").map((part) => part.trim()).filter(Boolean);
  return list.length ? list : DEFAULT_TRUST.slice();
}

function isTrustedProxyAddress(ip, trusted) {
  const s = validIp(ip);
  if (!s) return false;
  try {
    const setting = Array.isArray(trusted) ? trusted : trusted instanceof Set ? [...trusted] : DEFAULT_TRUST;
    return proxyaddr.compile(setting)(s, 0);
  } catch (e) {
    // 設定が壊れている場合は、接続元を信用しない(フェイルクローズ)
    return false;
  }
}

function socketIp(req) {
  return validIp((req && req.socket && req.socket.remoteAddress) ||
    (req && req.connection && req.connection.remoteAddress) || "");
}

function header(req, name) {
  if (!req || typeof req.get !== "function") return "";
  const value = req.get(name);
  return typeof value === "string" ? value : "";
}

function isTrustedProxyRequest(req, env = process.env) {
  return isTrustedProxyAddress(socketIp(req), trustSetting(env));
}

function envFlag(value) {
  if (typeof value === "string") return /^(1|true|yes|on)$/i.test(value.trim());
  return Boolean(value);
}

function netlifyEnvironment(env = process.env) {
  const e = env || {};
  return envFlag(e.NETLIFY) || Boolean(e.SITE_ID);
}

function vercelEnvironment(env = process.env) {
  return envFlag((env || {}).VERCEL);
}

// Netlify / Vercel の専用ヘッダは、プラットフォームの設定があるだけでは信用しない。
// 接続元が既定の信頼範囲または TRUST_PROXY_IPS にある場合だけ使う。直接公開ポートに
// 接続されたリクエストで、利用者がこれらのヘッダを偽装して回数制限をすり抜けるのを防ぐ。
// "false" のような文字列を true とみなししない。
function isPlatformProxy(req, env = process.env) {
  const e = env || {};
  return (netlifyEnvironment(e) || vercelEnvironment(e)) && isTrustedProxyRequest(req, e);
}

// 利用者の回線を見分ける目安。認証・レート制限のキーに使う。
function clientIp(req, env = process.env) {
  const e = env || {};
  const sock = socketIp(req) || "unknown";
  if (!isTrustedProxyRequest(req, e)) return sock;

  if (isPlatformProxy(req, e)) {
    if (netlifyEnvironment(e)) {
      const nf = validIp(header(req, "x-nf-client-connection-ip"));
      if (nf) return nf;
    }
    if (vercelEnvironment(e)) {
      const vc = validIp(header(req, "x-real-ip"));
      if (vc) return vc;
    }
  }

  try {
    // socket + XFF を右からたどり、最初に信用できないアドレスをクライアントとする。
    // 左側に偽装値があっても、直近のプロキシが追記した値より左は使わない。
    const addrs = proxyaddr.all(req, trustSetting(e));
    const candidate = addrs[addrs.length - 1];
    return validIp(candidate) || sock;
  } catch (e) {
    return sock;
  }
}

function forwardedProtocol(req, env = process.env) {
  if (!isTrustedProxyRequest(req, env)) return "";
  const value = (req && req.headers && req.headers["x-forwarded-proto"]) || "";
  if (typeof value !== "string") return "";
  // 複数ある場合は、直近のプロキシが追記した右端を採用する。左端を
  // 信用すると、利用者が先に "https" を付け足して HTTPS 判定をすり抜けられる。
  const parts = value.split(",").map((part) => part.trim().toLowerCase());
  const last = parts[parts.length - 1];
  return last === "http" || last === "https" ? last : "";
}

// 暗号化された接続か。プロキシの X-Forwarded-Proto は、信用できる経路から来た場合だけ参照する。
function isSecureRequest(req, env = process.env) {
  if (req && ((req.socket && req.socket.encrypted) || (req.connection && req.connection.encrypted))) return true;
  return forwardedProtocol(req, env) === "https";
}

module.exports = {
  DEFAULT_TRUST,
  normalizeIp,
  isTrustedProxyAddress,
  isTrustedProxyRequest,
  isPlatformProxy,
  netlifyEnvironment,
  vercelEnvironment,
  forwardedProtocol,
  clientIp,
  isSecureRequest,
};
