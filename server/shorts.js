"use strict";
// ショート動画の画面(/wkt/shorts)に出す「次の動画」を集める。
//   1. 今のショートの続き(YouTube のショートの並び)
//   2. 取れなければ(Render などで拒否されるとき)、ショートの検索。予備(yt-backup.js)も使う
const axios = require("axios");
const serverYt = require("./youtube.js");

const CACHE_MS = 30 * 60 * 1000; // 同じ検索を何度もしない(公式APIの検索は1日100回まで)
const CACHE_MAX = 200;
const QUERIES = ["#shorts", "#shorts おもしろ", "#shorts 猫", "#shorts 料理", "#shorts ゲーム", "#shorts 神業", "#shorts 犬", "#shorts スポーツ", "#shorts 音楽"];

const searches = new Map(); // 検索語 -> { at, list }
const metas = new Map();    // 動画ID -> { title, channelName }

function remember(map, key, value) {
    if (map.size >= CACHE_MAX) map.delete(map.keys().next().value);
    map.set(key, value);
    return value;
}

// タイトルとチャンネル名。oEmbed は軽く、拒否されにくい
async function meta(id) {
    if (metas.has(id)) return metas.get(id);
    const url = "https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/shorts/" + id);
    try {
        const data = (await axios.get(url, { timeout: 5000 })).data || {};
        if (typeof data.title !== "string") return { title: "", channelName: "" };
        return remember(metas, id, { title: data.title, channelName: String(data.author_name || "") });
    } catch (error) {
        console.error(`⚠️ ショートの題名の取得に失敗 (${id}): ${error.message}`);
        return { title: "", channelName: "" };
    }
}

async function search(q) {
    const hit = searches.get(q);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.list;
    const list = await serverYt.searchShorts(q);
    if (list.length) remember(searches, q, { at: Date.now(), list });
    return list;
}

// 毎回同じ順にならないように混ぜる
function shuffle(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

// from: 今いちばん後ろにあるショートのID(最初は空)、page: 何回目の読み込みか
async function feed(from, page) {
    if (from) {
        const ids = (await serverYt.getReelIds(from)).filter((id) => id !== from);
        if (ids.length) return ids.map((id) => ({ id }));
    }
    // 検索。偶数回目は、今のショートのハッシュタグで(似たものが続くように)
    const tag = from && page % 2 === 0 ? ((await meta(from)).title.match(/[#＃][^\s#＃]+/g) || []).find((t) => !/^[#＃]shorts?$/i.test(t)) : "";
    const q = tag ? `${tag} #shorts` : QUERIES[page % QUERIES.length];
    return shuffle(await search(q)).filter((v) => v.id !== from);
}

module.exports = { feed, meta };
