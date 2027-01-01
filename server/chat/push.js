"use strict";
// 閉じていても届く通知(Web Push)。本文は送らず、表示する文は sw.js の固定の文
const crypto = require("crypto");
const b64 = (b) => Buffer.from(b).toString("base64url");
// 通知サービスのURLだけを許可する(利用者が渡した任意の宛先へ、サーバーから送らない)
const HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
function validEndpoint(u) {
  try { const x = new URL(u); return u.length <= 600 && x.protocol === "https:" && !x.port && !x.username && HOSTS.test(x.hostname); } catch { return false; }
}
// 鍵は SESSION_SECRET から作るので、追加の環境変数はいらない
function vapidKeys(secret) {
  const d = crypto.createHmac("sha256", secret).update("chat/vapid").digest();
  const ecdh = crypto.createECDH("prime256v1"); ecdh.setPrivateKey(d);
  const pub = ecdh.getPublicKey();
  const key = crypto.createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: b64(d), x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) } });
  return { publicKey: b64(pub), key };
}
async function sendPush(endpoint, keys, now = Date.now()) {
  const head = b64(JSON.stringify({ typ: "JWT", alg: "ES256" })) + "." + b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 3600, sub: "https://github.com/WakameTube-Pro" }));
  const sig = crypto.sign("sha256", Buffer.from(head), { key: keys.key, dsaEncoding: "ieee-p1363" });
  const r = await fetch(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(3000), headers: { Authorization: `vapid t=${head}.${b64(sig)}, k=${keys.publicKey}`, TTL: "3600" } });
  return r.status;
}
module.exports = { validEndpoint, vapidKeys, sendPush };
