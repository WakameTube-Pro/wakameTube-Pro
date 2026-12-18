"use strict";
// 認証(ログイン・セッション)をまとめたモジュール。
// パスワード(ログイン画面の「認証コード」)は、環境変数 LOGIN_PASSWORD を優先して使う。設定していなければ "wakame" になる。
// セッションは SESSION_SECRET で署名したCookieで表す(サーバー側に保存しない)。
const crypto = require("crypto");

// 認証コード。環境変数 LOGIN_PASSWORD を設定すればそちらになり、設定していなければ既定の "wakame" のまま動く
const LOGIN_PASSWORD = process.env.LOGIN_PASSWORD || "wakame";

const COOKIE_NAME = "wkt_session";
// 別サイトのiframe内で保持されるように、Partitioned 版も併せて発行する
const PARTITIONED_COOKIE_NAME = "wkt_session_p";
// 旧方式の Cookie。もう認証には使わないが、残っていれば消す
const LEGACY_COOKIE_NAME = "loginok";
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30日
const MIN_SECRET_LENGTH = 32;
const TOKEN_VERSION = "v1";

function getSecret() {
  const secret = process.env.SESSION_SECRET || "";
  return secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

// ログインを受け付けられる状態か(署名用シークレット SESSION_SECRET が必要。パスワードは環境変数か既定値)
function isConfigured() {
  return Boolean(getSecret());
}

function sign(payload, secret) {
  return crypto.createHmac("sha256", secret).update(payload).digest("base64url");
}

function createSessionToken(nowMs = Date.now()) {
  const secret = getSecret();
  if (!secret) return null;
  const exp = Math.floor(nowMs / 1000) + SESSION_MAX_AGE_SEC;
  const payload = `${TOKEN_VERSION}.${exp}`;
  return `${payload}.${sign(payload, secret)}`;
}

function verifySessionToken(token, nowMs = Date.now()) {
  const secret = getSecret();
  if (!secret || typeof token !== "string") return false;

  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) return false;

  // 署名を比較する(時間で差が出ないように timingSafeEqual を使う)
  const payload = `${parts[0]}.${parts[1]}`;
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(parts[2]);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return false;

  // 有効期限を確認する
  const exp = Number(parts[1]);
  return Number.isInteger(exp) && nowMs < exp * 1000;
}

// 入力されたパスワードが正しいか。長さの違いで差が出ないよう、ハッシュ同士を比較する
function checkPassword(input) {
  const expected = LOGIN_PASSWORD;
  if (typeof input !== "string") return false;
  const a = crypto.createHash("sha256").update(input).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

// 認証Cookieの名前一覧を読み取り、どれか一つでも有効なら認証済みとする
function isAuthenticated(req) {
  const cookies = req.cookies || {};
  return [COOKIE_NAME, PARTITIONED_COOKIE_NAME].some((name) => verifySessionToken(cookies[name]));
}

// Set-Cookie の値を作る。https のときだけ Secure 付きの Cookie にする
function buildCookieHeaders(req, value, maxAge) {
  const base = `Path=/; HttpOnly; Max-Age=${maxAge}`;
  if (!req.secure) {
    return [`${COOKIE_NAME}=${value}; ${base}; SameSite=Lax`];
  }
  return [
    `${COOKIE_NAME}=${value}; ${base}; Secure; SameSite=None`,
    `${PARTITIONED_COOKIE_NAME}=${value}; ${base}; Secure; SameSite=None; Partitioned`,
  ];
}

function buildLegacyClearHeaders(req) {
  const base = "Path=/; Max-Age=0";
  const headers = [`${LEGACY_COOKIE_NAME}=; ${base}`];
  if (req.secure) {
    headers.push(`${LEGACY_COOKIE_NAME}=; ${base}; Secure; SameSite=None`);
    headers.push(`${LEGACY_COOKIE_NAME}=; ${base}; Secure; SameSite=None; Partitioned`);
  }
  return headers;
}

function issueSession(req, res) {
  const token = createSessionToken();
  if (!token) return false;
  res.append("Set-Cookie", buildCookieHeaders(req, token, SESSION_MAX_AGE_SEC));
  res.append("Set-Cookie", buildLegacyClearHeaders(req));
  return true;
}

function endSession(req, res) {
  res.append("Set-Cookie", buildCookieHeaders(req, "", 0));
  res.append("Set-Cookie", buildLegacyClearHeaders(req));
}

module.exports = {
  COOKIE_NAME,
  isConfigured,
  checkPassword,
  isAuthenticated,
  issueSession,
  endSession,
  // テスト用
  createSessionToken,
  verifySessionToken,
};
