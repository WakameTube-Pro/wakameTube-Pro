"use strict";
// 動画ページに出す「動画の情報」(タイトル・チャンネル・関連動画など)の取得。
//
// YouTube からの情報取得は、サーバーのIPによって拒否されたり、返事が来なかったりする。
// (動画のURLは別のAPIから取れていても、ここで失敗すると、ページ全体が出なくなっていた)
// そのため、ここでは失敗させない。取れなかったときは空の情報を返し、
// タイトルとチャンネル名だけを oEmbed で補って、再生はできるようにする。
const axios = require("axios");
const serverYt = require("./youtube.js");

// 準備(初回は YouTube クライアントの用意も含む)を待つ最大時間
const INFO_TIMEOUT_MS = Number(process.env.YT_INFO_TIMEOUT_MS) || 15000;
const OEMBED_TIMEOUT_MS = 4000;

const DEGRADED_MESSAGE = "YouTubeから動画の情報を取得できなかったため、タイトルなどを簡易表示しています。";

// youtubei.js の getInfo の結果。失敗・時間切れのときは {} (呼び出し側は ?. で読む)
async function fetchInfo(videoId) {
    let timer;
    try {
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`時間切れ(${INFO_TIMEOUT_MS}ミリ秒)`)), INFO_TIMEOUT_MS);
        });
        return (await Promise.race([serverYt.infoGet(videoId), timeout])) || {};
    } catch (error) {
        console.error(`⚠️ 動画情報の取得に失敗 (${videoId}): ${error.message}`);
        return {};
    } finally {
        clearTimeout(timer);
    }
}

// タイトルが無い(=情報が取れていない)ときに補う。videoInfo を書き換え、補ったら true を返す
async function fillMissing(videoId, videoInfo) {
    if (videoInfo.title) return false;
    let data = {};
    try {
        const url = "https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + videoId);
        data = (await axios.get(url, { timeout: OEMBED_TIMEOUT_MS })).data || {};
    } catch (error) {
        console.error(`⚠️ oEmbed の取得に失敗 (${videoId}): ${error.message}`);
    }
    videoInfo.title = typeof data.title === "string" && data.title ? data.title : "タイトルを取得できませんでした";
    if (!videoInfo.channelName && typeof data.author_name === "string") {
        videoInfo.channelName = data.author_name;
        if (videoInfo.channels && videoInfo.channels[0]) videoInfo.channels[0].name = data.author_name;
    }
    return true;
}

module.exports = { fetchInfo, fillMissing, DEGRADED_MESSAGE };
