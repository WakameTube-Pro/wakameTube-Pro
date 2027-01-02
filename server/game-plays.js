"use strict";
// ゲームが開かれた回数(よく遊ばれている順の表示に使う)。誰が遊んだかは残さない。
const { storeFromEnv } = require("./chat/store.js");
const KEY = "wkg:plays";
let store = null, queue = Promise.resolve(), known = null;
const db = () => store || (store = storeFromEnv(process.env));
const read = async () => { try { return JSON.parse((await db().exec([{ op: "get", key: KEY }]))[0]) || {}; } catch (e) { return {}; } };
// 一覧にあるゲームだけ数える
const ids = () => known || (known = new Set([...require("fs").readFileSync(require("path").join(__dirname, "../views/game/home.ejs"), "utf8").matchAll(/\/game\/games\?id=([\w.-]+)/g)].map((m) => m[1])));

function count(id) {
    if (!ids().has(id)) return queue;
    queue = queue.then(async () => {
        const all = await read(); all[id] = (all[id] || 0) + 1;
        await db().exec([{ op: "set", key: KEY, value: JSON.stringify(all) }]);
    }).catch((e) => console.error("[game-plays]", e.message));
    return queue;
}
async function top(n = 6) {
    await queue;
    return Object.entries(await read()).sort((a, b) => b[1] - a[1]).slice(0, n).map(([id]) => id);
}
module.exports = { count, top };
