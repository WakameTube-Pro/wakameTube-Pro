// 認証コード(server/auth.js)の確認。環境変数 LOGIN_PASSWORD を設定すればそちらが使われ、
// 設定していなければ既定の "wakame" が使われることを確かめる。
// LOGIN_PASSWORD はモジュールの読み込み時に1回だけ読まれる(実行中に書き換わらない)ため、
// 値を変えて試すたびに require をやり直す。
// 使い方: node auth.js  (tests ディレクトリで。../src を読む)
"use strict";
const path = require("path");
const SRC = path.resolve(process.argv[2] || "../src");
const AUTH_PATH = require.resolve(path.join(SRC, "server", "auth.js"));
let fails = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.log("NG:", m); } };

function freshAuth(loginPassword) {
  if (loginPassword === undefined) delete process.env.LOGIN_PASSWORD;
  else process.env.LOGIN_PASSWORD = loginPassword;
  delete require.cache[AUTH_PATH];
  return require(AUTH_PATH);
}

process.env.SESSION_SECRET = "x".repeat(40);

// ---- 環境変数を設定していないとき: 既定の "wakame" ----
{
  const auth = freshAuth(undefined);
  ok(auth.checkPassword("wakame") === true, "未設定のときは wakame が通る");
  ok(auth.checkPassword("Wakame") === false, "大文字小文字は区別する");
  ok(auth.checkPassword("wakame ") === false, "後ろに空白があると通らない");
  ok(auth.checkPassword("wakam") === false, "1文字足りないと通らない");
  ok(auth.checkPassword("") === false, "空は通らない");
  ok(auth.checkPassword(undefined) === false, "undefined は通らない");
  ok(auth.checkPassword(null) === false, "null は通らない");
  ok(auth.checkPassword(["wakame"]) === false, "配列は通らない");
  ok(auth.checkPassword({ toString: () => "wakame" }) === false, "文字列でないものは通らない");
}

// ---- 環境変数 LOGIN_PASSWORD を設定したとき: そちらが使われ、既定の wakame は通らなくなる ----
{
  const auth = freshAuth("my-custom-pass-1");
  ok(auth.checkPassword("my-custom-pass-1") === true, "環境変数 LOGIN_PASSWORD を設定すると、その値が通る");
  ok(auth.checkPassword("wakame") === false, "設定したときは、既定の wakame はもう通らない");
  ok(auth.checkPassword("My-Custom-Pass-1") === false, "大文字小文字は区別する(環境変数のときも)");
}
// 空文字を設定した場合は「未設定」と同じ扱いにする(.env に空で書いてあるだけで無効化されない)
{
  const auth = freshAuth("");
  ok(auth.checkPassword("wakame") === true, "環境変数が空文字のときは、未設定と同じで wakame が通る");
}

// ---- SESSION_SECRET は今までどおり(LOGIN_PASSWORD の設定有無とは無関係) ----
{
  const auth = freshAuth(undefined);
  ok(auth.isConfigured() === true, "SESSION_SECRET があれば isConfigured は true");
  process.env.SESSION_SECRET = "short";
  ok(auth.isConfigured() === false, "SESSION_SECRET が短いと isConfigured は false");
  process.env.SESSION_SECRET = "x".repeat(40);

  // セッションの発行と確認は今までどおり
  const tok = auth.createSessionToken();
  ok(typeof tok === "string" && auth.verifySessionToken(tok) === true, "セッショントークンを発行して確認できる");
  ok(auth.verifySessionToken(tok + "x") === false, "改ざんしたトークンは通らない");
}

console.log(fails ? `NG ${fails}/${n}` : `auth OK ${n}`);
process.exit(fails ? 1 : 0);
