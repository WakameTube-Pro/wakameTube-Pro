"use strict";
// ログイン(POST /login)の「まちがえた回数」の制限。パスワードの総当たりを遅くするための、簡単な部品。
//
//   - 同じ回線(IPアドレス)から、window(既定 10分)のあいだに max(既定 30)回まちがえたら、その window が終わるまで、
//     ログインを受け付けない(正しい認証コードでも断る。断られている間も、試す人にヒントを与えない)。
//   - ログインに成功したら、その回線のまちがえた回数は 0 に戻す(学校などで、同じ回線の人が打ち間違えただけで、
//     ほかの人が長く入れなくならないように)。
//   - 回数はサーバーのメモリに持つ。再起動で消える。Netlify / Vercel のような「サーバーレス」では、
//     インスタンスごとに別々に数えるので、あくまで「歯止め」(完全には止められない)。
//   - 覚える回線の数には上限(maxKeys)があり、いっぱいになったら、終わった window から消し、それでも多ければ古いものから消す。
// 環境変数(任意): LOGIN_MAX_FAILS (既定 30) / LOGIN_FAIL_WINDOW_SEC (既定 600)

function createLoginLimiter(options) {
  const o = Object.assign({ max: 30, windowMs: 10 * 60 * 1000, maxKeys: 10000, now: () => Date.now() }, options || {});
  const hits = new Map(); // key -> { count, resetAt }

  function prune(t) {
    if (hits.size < o.maxKeys) return;
    for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);
    while (hits.size >= o.maxKeys) { hits.delete(hits.keys().next().value); } // それでも多ければ、いちばん古いものから
  }

  // 受け付けてよいか。{ blocked: false } か { blocked: true, retryAfterSec }
  function check(key) {
    const t = o.now();
    const e = hits.get(key);
    if (!e) return { blocked: false };
    if (e.resetAt <= t) { hits.delete(key); return { blocked: false }; }
    if (e.count >= o.max) return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((e.resetAt - t) / 1000)) };
    return { blocked: false };
  }

  // まちがえたことを数える(window は、最初にまちがえたときから始まる)
  function fail(key) {
    const t = o.now();
    let e = hits.get(key);
    if (!e || e.resetAt <= t) { prune(t); e = { count: 0, resetAt: t + o.windowMs }; hits.set(key, e); }
    e.count++;
    return e.count;
  }

  function success(key) { hits.delete(key); }
  function size() { return hits.size; }

  return { check, fail, success, size, max: o.max, windowMs: o.windowMs };
}

// 環境変数から作る。正の整数でなければ、既定の値を使う
function fromEnv(env) {
  const e = env || process.env;
  const int = (v, dflt) => { const n = Number.parseInt(String(v == null ? "" : v).trim(), 10); return Number.isFinite(n) && n > 0 && String(n) === String(v).trim() ? n : dflt; };
  return createLoginLimiter({ max: int(e.LOGIN_MAX_FAILS, 30), windowMs: int(e.LOGIN_FAIL_WINDOW_SEC, 600) * 1000 });
}

module.exports = { createLoginLimiter, fromEnv };
