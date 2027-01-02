"use strict";
// しょうガジノのランキング。保存先はチャットと同じ仕組み(メモリか Upstash)。
// 点数は端末から届くので、書き換えは防げない(遊びの順位として扱う)。
const crypto = require("crypto");
const { storeFromEnv } = require("./chat/store.js");
const KEY = "wkg:shoga:rank", BAN = "wkg:shoga:ban", MAX = 300;
const TOTAL = ["best", "streak", "lv", "won"], WEEKLY = ["net", "wstreak", "wwon"];

let store = null, queue = Promise.resolve();
const db = () => store || (store = storeFromEnv(process.env));
const hash = (s) => crypto.createHash("sha256").update(String(s)).digest("hex").slice(0, 16);
// 月曜はじまり(日本時間)の週番号。ゲーム側の weekNo と同じ式
const weekNo = (ms = Date.now()) => Math.floor((Math.floor((ms + 324e5) / 864e5) - 4) / 7);

async function read() {
    const text = (await db().exec([{ op: "get", key: KEY }]))[0];
    try { return JSON.parse(text) || {}; } catch (e) { return {}; }
}
// 順番に読んで書き戻す
// shortcut: 順番待ちはこのプロセス内だけ。サーバーレスで同時に送ると片方が漏れることがある(次に開けば直る)
function change(fn) {
    const run = queue.then(async () => {
        const all = await read();
        fn(all);
        const keep = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, MAX);
        await db().exec([{ op: "set", key: KEY, value: JSON.stringify(Object.fromEntries(keep)) }]);
        return all;
    });
    queue = run.catch(() => {});
    return run;
}

// 返すのは名前と点数だけ(id を知ると、他人の記録を上書きできるため)
function boards(all, id) {
    const me = id ? hash(id) : "", week = weekNo();
    // 先週の稼ぎの上位3人
    const last = (v) => [v.week, v.prev].find((w) => w && w.k === week - 1);
    const champs = Object.entries(all).filter(([, v]) => last(v) && last(v).net > 0).sort((a, b) => last(b[1]).net - last(a[1]).net).slice(0, 3).map(([k]) => k);
    const board = (get) => Object.entries(all)
        .map(([k, v]) => ({ name: v.name, best: v.best, value: get(v), me: k === me, champ: champs.indexOf(k) + 1 }))
        .filter((x) => x.value > 0).sort((a, b) => b.value - a.value).slice(0, 20);
    const out = {};
    for (const f of TOTAL) out[f] = board((v) => v[f]);
    for (const f of WEEKLY) out[f] = board((v) => (v.week && v.week.k === week ? v.week[f] : 0));
    return out;
}

const int = (n) => (Number.isSafeInteger(n) && Math.abs(n) <= 1e15 ? n : 0);
const validId = (id) => typeof id === "string" && /^[a-z0-9]{16,40}$/.test(id);
const validScore = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 1e15;

async function list(id) { return boards(await read(), id); }

// 消された人は null
async function submit(id, name, score, extra = {}) {
    const key = hash(id);
    if ((await db().exec([{ op: "sismember", key: BAN, member: key }]))[0]) return null;
    const all = await change((all) => {
        const old = all[key] || {}, w = extra.week;
        const e = all[key] = { name, at: Date.now(), best: Math.max(score, old.best || 0), week: old.week, prev: old.prev };
        if (w && w.k === weekNo() && old.week && old.week.k !== w.k) e.prev = old.week;
        for (const f of TOTAL.slice(1)) e[f] = Math.max(int(extra[f]), old[f] || 0);
        if (w && w.k === weekNo()) e.week = { k: w.k, net: int(w.net), wstreak: int(w.streak), wwon: int(w.won) };
    });
    return boards(all, id);
}

// 管理者用。消した端末は、もう登録できない(端末の保存データを消すと別の人になる)
async function adminList() {
    return Object.entries(await read()).map(([key, v]) => ({ key, name: v.name, best: v.best })).sort((a, b) => b.best - a.best);
}
async function remove(key) {
    if (!/^[0-9a-f]{16}$/.test(String(key))) return false;
    await db().exec([{ op: "sadd", key: BAN, member: key }]);
    await change((all) => { delete all[key]; });
    return true;
}

// 同じ回線から10分に300回まで(学校などは同じ回線を大勢で使う)
async function allow(ip) {
    return (await db().exec([{ op: "incr", key: "wkg:shoga:ip:" + hash(ip), ttl: 600 }]))[0] <= 300;
}

module.exports = { list, submit, allow, validId, validScore, adminList, remove, weekNo };
