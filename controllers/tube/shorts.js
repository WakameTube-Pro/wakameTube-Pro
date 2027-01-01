"use strict";
// ショート動画を、縦にスクロールして次々に見る画面 (/wkt/shorts)
const express = require("express");
const router = express.Router();
const shorts = require("../../server/shorts.js");
const embed = require("./youtube.js");
const { isVideoId } = require("../../server/safe-id.js");
const playbackPrefs = require("../../server/playback-prefs.js");
const wrap = require("../../server/async-handler.js");

router.get("/api/feed", wrap(async (req, res) => {
    const from = isVideoId(req.query.from) ? req.query.from : "";
    const page = Math.min(Math.max(parseInt(req.query.page, 10) || 0, 0), 1000);
    try {
        res.json({ items: (await shorts.feed(from, page)).map(({ id, title }) => ({ id, title })) });
    } catch (error) {
        console.error("ショートの読み込みに失敗:", error.message);
        res.status(502).json({ items: [] });
    }
}));

router.get("/api/search", wrap(async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    if (!q) return res.status(400).json({ items: [] });
    try { const items = await require("../../server/youtube.js").searchShorts(q); return res.json({ items: (items || []).map(({ id, title }) => ({ id, title })) }); }
    catch (e) { console.error("ショート検索に失敗:", e.message); return res.status(502).json({ items: [] }); }
}));

router.get("/api/info/:id", wrap(async (req, res) => {
    if (!isVideoId(req.params.id)) return res.status(400).json({});
    res.json(await shorts.meta(req.params.id));
}));

// サーバーから取得して再生するときの、動画(と音声)のURL
router.get("/api/stream/:id", wrap(async (req, res) => {
    if (!isVideoId(req.params.id)) return res.status(400).json({});
    const names = String(req.query.skip || "").split(",").filter(Boolean).slice(0, 10);
    const { order } = playbackPrefs.fromRequest(req); // 動画ページの「サーバーの優先順位」と同じ
    const result = await shorts.stream(req.params.id, order, String(req.query.first || ""), names);
    res.set("Cache-Control", "private, no-store");
    res.status(result.video ? 200 : 502).json(result);
}));

router.get(["/", "/:id"], wrap(async (req, res) => {
    const startId = req.params.id || "";
    if (startId && !isVideoId(startId)) return res.status(400).send("videoIDが正しくありません");
    // Education の再生に付けるパラメーター(動画ページで選んだもの)。取れなければ nocookie を使う
    const eduParam = await embed.eduParam(req).catch(() => "");
    res.render("tube/shorts.ejs", { config: { startId, eduParam: String(eduParam || "").trim() } });
}));

// Express 4 の async ハンドラで漏れた例外も、API は JSON で返す
router.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    console.error("ショート動画ルートエラー:", err && err.message ? err.message : err);
    if (req.path.startsWith("/api/")) {
        const body = req.path.includes("/stream/")
            ? { video: null, error: "動画を取得できませんでした。" }
            : { items: [], error: "動画を取得できませんでした。" };
        return res.status(502).json(body);
    }
    next(err);
});

module.exports = router;
