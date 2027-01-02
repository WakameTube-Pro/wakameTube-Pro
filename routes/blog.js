const express = require("express");
const router = express.Router();
const path = require("path");
const { isSafeId } = require("../server/safe-id.js");

// 通常のNode.jsサーバー用のインメモリキャッシュ変数
let cachedStatsData = null;
let statsCacheTimestamp = 0;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1時間（ミリ秒）

router.get("/", (req, res) => {
  // お知らせは README の更新履歴から作る(読めない環境では出さない)
  let news = [];
  try {
    news = require("fs").readFileSync(path.join(__dirname, "../README.md"), "utf8").split(/\r?\n/)
      .map((l) => l.match(/^- (\d{4}\/\d{2}\/\d{2}) - \*\*(ver\.[\d.]+)\*\* (.+)$/)).filter(Boolean).slice(-8).reverse();
  } catch (e) {}
  res.render("blog/home", { news });
});

// Stats用のルートを /b/:id より前に定義する
router.get("/b/stats", async (req, res) => {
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
    const response = await fetch("https://stats.uptimerobot.com/api/getMonitorList/h5He3VeuIe");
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
});

// 汎用的なブログページのレンダリング
router.get("/b/:id", (req, res, next) => {
  if (!isSafeId(req.params.id)) return next();
  res.render(`blog/${req.params.id}`);
});



module.exports = router;
