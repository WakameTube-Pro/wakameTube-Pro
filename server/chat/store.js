"use strict";
// チャットの保存先。どのホスティングでも動くように、中身を差し替えられる形にしてある。
//
//   memory  … このプロセスのメモリ。Render / Railway / Koyeb / Docker など「常時動くサーバー」向け。
//             再起動すると消える(荒れた履歴が残らない、という利点でもある)。
//             Netlify / Vercel のようなサーバーレスでは、リクエストごとに別のプロセスで動くので使えない。
//   upstash … Upstash Redis(REST)。サーバーレスでも共有できる。環境変数で有効になる。
//             UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN (Vercel KV の KV_REST_API_URL / KV_REST_API_TOKEN も可)
//
// どちらも exec(ops) だけを持つ。ops は下の「操作」の配列で、結果も同じ順の配列で返る。
// 1回の exec は、Upstash では HTTP リクエスト1回(パイプライン)にまとまる。
//
// 操作(op):
//   get {key}                        → 文字列 | null
//   set {key, value, ttl?}           → true     (ttl は秒。無ければ期限なし)
//   del {key}                        → true
//   incr {key, ttl?, by?}            → 数値     (ttl は、キーが新しいときだけ設定する = 窓の始まりから数える)
//   push {key, value, max, ttl?}     → true     (リストの先頭に追加し、max 件に切る。ttl は毎回更新する)
//   range {key, n}                   → 文字列[] (新しい順に n 件)
//   sadd {key, member, ttl?}         → {added, size}
//   smembers {key}                   → 文字列[]
//   srem {key, member}               → true
//   sismember {key, member}          → true | false
//   scard {key}                      → 数値
//   ttl {key}                        → 残り秒 | -1(期限なし) | -2(キーなし)

class StoreError extends Error {
    constructor(message) { super(message); this.name = "StoreError"; }
}

// ---- メモリ版 ---------------------------------------------------------------

function createMemoryStore({ now = Date.now, maxKeys = 20000 } = {}) {
    const m = new Map(); // key -> { v, exp }  (v は 文字列 | 配列 | Set)

    const live = (k) => {
        const e = m.get(k);
        if (!e) return null;
        if (e.exp && e.exp <= now()) { m.delete(k); return null; }
        return e;
    };
    const touch = (e, ttl) => { if (ttl) e.exp = now() + ttl * 1000; };
    // 利用者が増やせるキー(ip ごとのカウンターなど)で、メモリが際限なく増えないようにする
    const make = (k, v) => {
        if (m.size >= maxKeys) {
            for (const [kk, ee] of m) if (ee.exp && ee.exp <= now()) m.delete(kk);
            while (m.size >= maxKeys) m.delete(m.keys().next().value);
        }
        const e = { v, exp: 0 };
        m.set(k, e);
        return e;
    };

    const run = {
        get: (o) => { const e = live(o.key); return e && typeof e.v === "string" ? e.v : null; },
        set: (o) => {
            m.delete(o.key);
            const e = make(o.key, String(o.value));
            touch(e, o.ttl);
            return true;
        },
        del: (o) => { m.delete(o.key); return true; },
        incr: (o) => {
            let e = live(o.key);
            if (!e) e = make(o.key, "0");
            e.v = String(Number(e.v) + (o.by ?? 1));
            if (o.ttl && !e.exp) touch(e, o.ttl); // EXPIRE ... NX と同じ: 期限が無いときだけ付ける
            return Number(e.v);
        },
        push: (o) => {
            let e = live(o.key);
            if (!e) e = make(o.key, []);
            e.v.unshift(String(o.value));
            if (e.v.length > o.max) e.v.length = o.max;
            touch(e, o.ttl);
            return true;
        },
        range: (o) => { const e = live(o.key); return e && Array.isArray(e.v) ? e.v.slice(0, o.n) : []; },
        sadd: (o) => {
            let e = live(o.key);
            if (!e) e = make(o.key, new Set());
            const added = !e.v.has(String(o.member));
            e.v.add(String(o.member));
            touch(e, o.ttl);
            return { added, size: e.v.size };
        },
        smembers: (o) => { const e = live(o.key); return e && e.v instanceof Set ? [...e.v] : []; },
        srem: (o) => { const e = live(o.key); if (e && e.v instanceof Set) { e.v.delete(String(o.member)); if (!e.v.size) m.delete(o.key); } return true; },
        sismember: (o) => { const e = live(o.key); return Boolean(e && e.v instanceof Set && e.v.has(String(o.member))); },
        scard: (o) => { const e = live(o.key); return e && e.v instanceof Set ? e.v.size : 0; },
        expire: (o) => { const e = live(o.key); if (e) touch(e, o.ttl); return true; },
        ttl: (o) => { const e = live(o.key); if (!e) return -2; if (!e.exp) return -1; return Math.max(0, Math.round((e.exp - now()) / 1000)); },
    };

    return {
        kind: "memory",
        size: () => m.size,
        async exec(ops) {
            return ops.map((o) => {
                const f = run[o.op];
                if (!f) throw new StoreError("unknown op: " + o.op);
                return f(o);
            });
        },
    };
}

// ---- Upstash (REST) 版 -------------------------------------------------------

// 1つの op を Redis のコマンドに直す。cmds がコマンド列、pick が結果の取り出し方
const S = (v) => String(v);
function plan(o) {
    switch (o.op) {
        case "get": return { cmds: [["GET", o.key]], pick: (r) => (r[0] === undefined ? null : r[0]) };
        case "set": return { cmds: [o.ttl ? ["SET", o.key, S(o.value), "EX", S(Math.ceil(o.ttl))] : ["SET", o.key, S(o.value)]], pick: () => true };
        case "del": return { cmds: [["DEL", o.key]], pick: () => true };
        case "incr": return {
            cmds: [["INCRBY", o.key, S(o.by ?? 1)], ...(o.ttl ? [["EXPIRE", o.key, S(Math.ceil(o.ttl)), "NX"]] : [])],
            pick: (r) => Number(r[0]),
        };
        case "push": return {
            cmds: [["LPUSH", o.key, S(o.value)], ["LTRIM", o.key, "0", S(o.max - 1)], ...(o.ttl ? [["EXPIRE", o.key, S(Math.ceil(o.ttl))]] : [])],
            pick: () => true,
        };
        case "range": return { cmds: [["LRANGE", o.key, "0", S(o.n - 1)]], pick: (r) => r[0] || [] };
        case "sadd": return {
            cmds: [["SADD", o.key, S(o.member)], ["SCARD", o.key], ...(o.ttl ? [["EXPIRE", o.key, S(Math.ceil(o.ttl))]] : [])],
            pick: (r) => ({ added: Number(r[0]) === 1, size: Number(r[1]) }),
        };
        case "smembers": return { cmds: [["SMEMBERS", o.key]], pick: (r) => r[0] || [] };
        case "srem": return { cmds: [["SREM", o.key, S(o.member)]], pick: () => true };
        case "sismember": return { cmds: [["SISMEMBER", o.key, S(o.member)]], pick: (r) => Number(r[0]) === 1 };
        case "scard": return { cmds: [["SCARD", o.key]], pick: (r) => Number(r[0]) };
        case "expire": return { cmds: [["EXPIRE", o.key, S(Math.ceil(o.ttl))]], pick: () => true };
        case "ttl": return { cmds: [["TTL", o.key]], pick: (r) => Number(r[0]) };
        default: throw new StoreError("unknown op: " + o.op);
    }
}

function createUpstashStore({ url, token, fetchImpl = globalThis.fetch, timeoutMs = 4000 }) {
    const endpoint = String(url).replace(/\/+$/, "") + "/pipeline";
    return {
        kind: "upstash",
        async exec(ops) {
            if (!ops.length) return [];
            const plans = ops.map(plan);
            const cmds = plans.flatMap((p) => p.cmds);
            let res;
            try {
                res = await fetchImpl(endpoint, {
                    method: "POST",
                    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
                    body: JSON.stringify(cmds),
                    signal: AbortSignal.timeout(timeoutMs),
                });
            } catch (e) {
                throw new StoreError("store unreachable (" + (e && e.name) + ")"); // トークンやURLをメッセージに入れない
            }
            if (!res.ok) throw new StoreError("store http " + res.status);
            let arr;
            try { arr = await res.json(); } catch { throw new StoreError("store bad json"); }
            if (!Array.isArray(arr) || arr.length !== cmds.length) throw new StoreError("store bad response");
            for (const r of arr) if (r && r.error) throw new StoreError("store error: " + String(r.error).slice(0, 80));
            let i = 0;
            return plans.map((p) => {
                const part = arr.slice(i, i + p.cmds.length).map((r) => r.result);
                i += p.cmds.length;
                return p.pick(part);
            });
        },
    };
}

// ---- 環境変数から選ぶ ------------------------------------------------------

// サーバーレス(関数ごとに別プロセス)で動いているか。Netlify は関数の実行中 NETLIFY が無く SITE_ID が入る
function isServerless(env = process.env) {
    return Boolean(env.NETLIFY || env.SITE_ID || env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME || env.LAMBDA_TASK_ROOT || env.FUNCTION_TARGET);
}

function storeFromEnv(env = process.env, opts = {}) {
    const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || "";
    const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || "";
    if (url && token && /^https?:\/\//i.test(url)) return createUpstashStore({ url, token, ...opts });
    return createMemoryStore(opts);
}

module.exports = { StoreError, createMemoryStore, createUpstashStore, storeFromEnv, isServerless };
