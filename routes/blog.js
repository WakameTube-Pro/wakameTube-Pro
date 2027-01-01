const express = require("express");
const router = express.Router();
const path = require("path");
const { isSafeId } = require("../server/safe-id.js");
const wrap = require("../server/async-handler.js");

// 通常のNode.jsサーバー用のインメモリキャッシュ変数
let cachedStatsData = null;
let statsCacheTimestamp = 0;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1時間（ミリ秒）

router.get("/", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.type("application/json; charset=utf-8").send(JSON.stringify(process.versions, null, 2));
});

// Stats用のルートを /b/:id より前に定義する
router.get("/b/stats", wrap(async (req, res) => {
  try {
    // ログインが必要なページなので、CDN(共有キャッシュ)には載せず、ブラウザだけに1時間キャッシュさせる
    res.set('Cache-Control', 'private, max-age=3600');

    const now = Date.now();

    // 1. メモリ上のキャッシュが有効期間内（1時間以内）かチェック
    if (cachedStatsData && (now - statsCacheTimestamp < CACHE_TTL_MS)) {
      console.log("Serving stats from memory cache");
      return res.render("blog/stats", { monitorData: cachedStatsData });
    }

    // 2. キャッシュが古い、または無い場合はAPIから取得
    console.log("Fetching new stats from UptimeRobot API");
    const response = await fetch("https://stats.uptimerobot.com/api/getMonitorList/h5He3VeuIe", { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error("UptimeRobot HTTP " + response.status);
    const data = await response.json();

    // 次回以降のためにデータをメモリに保存し、時間を更新
    if (data && data.status === 'ok') {
      cachedStatsData = data;
      statsCacheTimestamp = now;
    }

    // EJSにデータを渡してレンダリング
    res.render("blog/stats", { monitorData: data });

  } catch (error) {
    console.error("Failed to fetch UptimeRobot stats:", error);
    // エラーが発生した場合はキャッシュさせないように no-store を上書き設定
    res.set('Cache-Control', 'no-store');
    res.render("blog/stats", { monitorData: null });
  }
}));

// 汎用的なブログページのレンダリング
router.get("/b/:id", (req, res, next) => {
  if (!isSafeId(req.params.id)) return next();
  res.render(`blog/${req.params.id}`);
});

router.use("/n", require("../controllers/blog/getblog"));

module.exports = router;
