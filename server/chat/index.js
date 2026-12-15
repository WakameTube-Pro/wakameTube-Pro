"use strict";
// 環境変数からチャットを組み立てる(ここだけが環境を読む)。
//
// チャットは次のどれかが欠けていると「閉じたまま」になる(安全側)。管理人のいないチャットを、公開先で誤って動かさないため。
//   SESSION_SECRET        … 32文字以上(サイトのログインと同じもの)。端末の目印の署名に使う
//   CHAT_ADMIN_PASSWORD   … 8文字以上。管理人ページのパスワード(サイトのパスワードとは別のものにする)
//   保存先                … サーバーレス(Netlify / Vercel など)では Upstash Redis(REST)が必須。
//                           UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN (Vercel KV の KV_REST_API_URL / KV_REST_API_TOKEN も可)
//                           常時動くサーバーなら、無くてもメモリで動く(再起動で発言は消える)
const { createChat } = require("./service.js");
const { storeFromEnv, isServerless } = require("./store.js");

function build(env = process.env, opts = {}) {
    const secret = env.SESSION_SECRET || "";
    const adminPassword = env.CHAT_ADMIN_PASSWORD || "";
    const store = opts.store || storeFromEnv(env);
    let closed = null;
    if (secret.length < 32) closed = "no-secret";
    else if (adminPassword.length < 8) closed = "no-admin";
    else if (isServerless(env) && store.kind === "memory") closed = "needs-store";
    // 書き込まれたら止める「合言葉」。サイトのパスワードは、短くて一般的なことばのことがあるので、8文字以上のときだけ対象にする
    const sitePassword = env.LOGIN_PASSWORD || "";
    const secrets = [adminPassword, sitePassword.length >= 8 ? sitePassword : ""].filter(Boolean);
    const chat = createChat({ store, secret: secret || "x".repeat(32), adminPassword: adminPassword || "-", secrets, closed, ...(opts.chat || {}) });
    return { chat, closed, storeKind: store.kind };
}

let cached = null;
const get = () => cached || (cached = build());
const reset = () => { cached = null; };

// 利用者の回線を見分ける目安(保存はしない。ハッシュ化して短時間のカウンターにだけ使う)。
// Netlify / Vercel では、プラットフォームが付けるヘッダを優先する(その環境では、利用者が偽れない)
function clientIp(req, env = process.env) {
    if ((env.NETLIFY || env.SITE_ID) && req.get("x-nf-client-connection-ip")) return req.get("x-nf-client-connection-ip");
    if (env.VERCEL && req.get("x-real-ip")) return req.get("x-real-ip");
    return req.ip;
}

module.exports = { build, get, reset, clientIp };
