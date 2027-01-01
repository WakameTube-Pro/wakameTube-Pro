"use strict";
// メモリ内の単純な固定ウィンドウ・レートリミッタ。
// 外部サービスへの依存を増やさず、AI API の連打を抑えるために使う。
// サーバーレスではインスタンスごとの制限になる点は login-limit.js と同じ。
function createRateLimiter({ windowMs = 60000, max = 10, now = Date.now, maxEntries = 1000 } = {}) {
  const window = Math.max(1, Number(windowMs) || 60000);
  const limit = Math.max(1, Math.floor(Number(max) || 1));
  const capacity = Math.max(1, Math.floor(Number(maxEntries) || 1000));
  const entries = new Map();
  const clock = typeof now === "function" ? now : Date.now;

  function prune(t) {
    for (const [key, entry] of entries) {
      if (t - entry.start >= window) entries.delete(key);
    }
    while (entries.size > capacity) entries.delete(entries.keys().next().value);
  }

  return function check(key) {
    const k = String(key || "unknown");
    const t = clock();
    prune(t);
    let entry = entries.get(k);
    if (!entry || t - entry.start >= window) {
      entry = { start: t, count: 0 };
      entries.set(k, entry);
      prune(t);
    }
    if (entry.count >= limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((entry.start + window - t) / 1000)),
      };
    }
    entry.count++;
    return { allowed: true, remaining: Math.max(0, limit - entry.count), retryAfterSec: 0 };
  };
}

module.exports = { createRateLimiter };
