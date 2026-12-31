"use strict";
// ショート動画の画面(/wkt/shorts)に出す「次の動画」を集める。
//   1. 今のショートの続き(YouTube のショートの並び)
//   2. 取れなければ(Render などで拒否されるとき)、ショートの検索。予備(yt-backup.js)も使う
const axios = require("axios");
const serverYt = require("./youtube.js");
const wakame = require("./wakame.js");
const playbackPrefs = require("./playback-prefs.js");

const CACHE_MS = 30 * 60 * 1000; // 同じ検索を何度もしない(公式APIの検索は1日100回まで)
const CACHE_MAX = 200;
const QUERIES = ["#shorts 日本", "#shorts おもしろ", "#shorts 猫", "#shorts 料理", "#shorts ゲーム", "#shorts 神業", "#shorts 犬", "#shorts スポーツ", "#shorts 音楽"];

// 日本語(かなを含む題名)を先に。十分あれば日本語だけにする
const JA = /[\u3040-\u30ff]/;
const MIN_JA = 3;
function japaneseFirst(list) {
  const ja = list.filter((v) => JA.test(v.title || ""));
  return ja.length >= MIN_JA ? ja : [...ja, ...list.filter((v) => !JA.test(v.title || ""))];
}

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
        const found = await Promise.all(ids.slice(0, 20).map(async (id) => ({ id, title: (await meta(id)).title })));
    const ja = found.filter((v) => JA.test(v.title));
    if (ja.length >= MIN_JA) return ja.map(({ id }) => ({ id }));
    // 日本語が少ないときは、下の日本語の検索に切り替える
    }
    // 検索。偶数回目は、今のショートのハッシュタグで(似たものが続くように)
    const tag = from && page % 2 === 0 ? ((await meta(from)).title.match(/[#＃][^\s#＃]+/g) || []).find((t) => !/^[#＃]shorts?$/i.test(t)) : "";
    const q = tag ? `${tag} #shorts` : QUERIES[page % QUERIES.length];
    return japaneseFirst(shuffle(await search(q))).filter((v) => v.id !== from);
}

// ---- サーバーから取得して再生するためのストリーム ----
const STREAM_MS = 10 * 60 * 1000; // 取得したURLを覚える時間(通常の動画ページの、短いほうと同じ)
const TRY_MS = 12000;             // 1つのサーバーを待つ時間
const MAX_TRIES = 3;              // 1回の依頼で試すサーバーの数
const streams = new Map();        // "動画ID サーバー" -> { at, data }

const heightOf = (s) => playbackPrefs.parseQualityName(s.name).height;
const playable = (s) => Boolean(s && s.url) && s.container !== "m3u8" && !/\.m3u8|manifest/.test(s.url);
// 720p 以下でいちばん大きいもの。無ければ、いちばん小さいもの
function best(list) {
    const sorted = list.slice().sort((a, b) => heightOf(a) - heightOf(b));
    return sorted.filter((s) => heightOf(s) <= 720).pop() || sorted[0];
}

// 映像と音声が入った1本を優先する。無ければ、映像と音声を別々に渡す(画面側で合わせて再生する)
function pick(data) {
    const video = (data.streamUrls || []).filter(playable);
    const combined = best(video.filter((s) => s.container === "統合"));
    if (combined) return { video: combined.url };
    const audios = (data.audioUrls || []).filter(playable);
    // 先頭が既定の言語。同じ言語の中では、どの端末でも鳴る m4a / mp4 を選ぶ
    const audio = audios.find((a) => a.group === audios[0].group && /m4a|mp4/.test(a.container || "")) || audios[0];
    const only = best(video);
    return only && audio ? { video: only.url, audio: audio.url } : null;
}

function within(promise, ms) {
    let timer;
    const slow = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("返事が遅い")), ms); });
    return Promise.race([promise, slow]).finally(() => clearTimeout(timer));
}

// order: 試すサーバーの順。前にうまくいったものは first、この動画で再生できなかったものは skip
async function stream(id, order, first, skip) {
    const list = order.filter((s) => !skip.includes(s));
    if (list.includes(first)) list.unshift(...list.splice(list.indexOf(first), 1));
    const failed = [];
    for (const server of list.slice(0, MAX_TRIES)) {
        const key = `${id} ${server}`;
        const hit = streams.get(key);
        if (hit && Date.now() - hit.at < STREAM_MS) return { server, ...hit.data };
        try {
            const data = pick(await within(wakame.getYouTube(id, server), TRY_MS));
            if (data) {
                remember(streams, key, { at: Date.now(), data });
                return { server, ...data };
            }
        } catch (error) {
            console.error(`⚠️ ショートの取得に失敗 (${id} / ${server}): ${error.message}`);
        }
        failed.push(server);
    }
    return { failed };
}

module.exports = { feed, meta, stream };
