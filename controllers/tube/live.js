const wrap = require("../../server/async-handler.js");
const express = require("express");
const router = express.Router();
const axios = require("axios");
const { pipeline } = require("stream");
const wakamess = require("../../server/wakame.js");
const { isVideoId } = require("../../server/safe-id.js");
const { assertPublicHttpUrl, safeAxiosOptions } = require("../../server/safe-url.js");

const user_agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.198 Safari/537.36";

const RETRY_DELAY_MS = 1000;
const MINIGET_RETRY_LIMIT = 3;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

router.get("/s/:id", wrap(async (req, res) => {
    const videoId = req.params.id;
    if (!isVideoId(videoId)) return res.status(400).send("videoIDが正しくありません");
    try {
        const videoInfo = await wakamess.ggvideo(videoId);
        const hlsUrl = videoInfo.hlsUrl;
        if (typeof hlsUrl !== "string" || !hlsUrl) {
            return res.status(500).send("No live stream URL available.");
        }
        // hlsUrl は外部のInvidiousサーバーが返した値なので、内部ネットワークのアドレスは取得しない
        assertPublicHttpUrl(hlsUrl);

        // 配信の取得は「まだ1バイトも返していない間」だけやり直す。
        // 送信が始まったあとで失敗したら、やり直さずに接続を切る
        // (同じ res に別のストリームを重ねて書いたり、送信済みの res にエラー本文を書いて
        //  サーバーごと落ちたりするのを防ぐ)。
        let upstream = null;
        let lastError = null;
        for (let attempt = 0; attempt <= MINIGET_RETRY_LIMIT; attempt++) {
            try {
                upstream = await axios.get(hlsUrl, safeAxiosOptions({
                    responseType: "stream",
                    timeout: 15000,
                    headers: { "User-Agent": user_agent },
                }));
                break;
            } catch (err) {
                lastError = err;
                console.error(`Error fetching stream. (${attempt + 1}/${MINIGET_RETRY_LIMIT + 1}):`, err.message);
                if (attempt < MINIGET_RETRY_LIMIT) await sleep(RETRY_DELAY_MS);
            }
        }
        if (!upstream) {
            console.error("Failed to fetch stream after retries:", lastError && lastError.message);
            return res.status(502).send("Failed to fetch stream after multiple retries.");
        }

        res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
        pipeline(upstream.data, res, (err) => {
            if (err) console.error("Error while streaming HLS:", err.message);
            else console.log("Stream ended.");
        });
    } catch (error) {
        console.error("Error fetching video info:", error);
        if (!res.headersSent) res.status(500).send("ライブ配信を取得できませんでした。");
    }
}));

module.exports = router;
