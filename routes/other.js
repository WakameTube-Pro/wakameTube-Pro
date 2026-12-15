const express = require("express");
const router = express.Router();
const path = require("path");
const { isSafeId } = require("../server/safe-id.js");

// 対応させたいパスのリスト
const targets = ["sia", "xerox", "wista", "nkys", "uow", "labo5", "player", "min", "yuto"];

// キャッシュ用の変数と24時間の有効期限設定 (コンテナ生存期間用)
let tvCache = { data: null, timestamp: 0 };
const CACHE_TTL = 24 * 60 * 60 * 1000; // 24時間 (ミリ秒)
const GITHUB_RAW_URL = "https://raw.githubusercontent.com/toka-kun/Education/refs/heads/main/apis/hlsUrls.json";

router.get("/", (req, res) => {
  res.render("other/home");
});

// X
router.use("/x", require("../controllers/other/x"));

// Twitch (ライブ/カテゴリー/チャンネル/VOD/クリップ)
router.use("/ttv", require("../controllers/other/twitch"));

// TV専用ルーティング（キャッシュとデータフェッチ）
router.get("/tv", async (req, res) => {
  const now = Date.now();

  // キャッシュがない、または24時間経過している場合にフェッチ
  if (!tvCache.data || now - tvCache.timestamp > CACHE_TTL) {
    try {
      const response = await fetch(GITHUB_RAW_URL);
      const jsonData = await response.json();

      // hlsUrls.json はフィルタリングせず、そのままキャッシュする
      tvCache = { data: jsonData, timestamp: now };
    } catch (error) {
      console.error("HLS Data fetch error:", error);
      // フェッチ失敗時は既存のキャッシュを使用するか、空のデータを渡す
      if (!tvCache.data) tvCache.data = {};
    }
  }

  // このページはログインが必要なので、CDN (共有キャッシュ) には載せない。
  // public/s-maxage を付けると、CDN がログイン無しの人にも同じページを返してしまう。
  // ブラウザだけが10分間キャッシュする (private)。
  res.setHeader("Cache-Control", "private, max-age=600");

  // 取得した hlsUrls.json をそのままEJSに渡す
  res.render("other/tv/home", { tvData: JSON.stringify(tvCache.data) });
});

// リスト内の各項目に対して自動的にルーティングを設定
targets.forEach((target) => {
  router.get(`/${target}`, (req, res) => {
    res.render(`other/${target}/home`);
  });

  router.get(`/${target}/:id`, (req, res, next) => {
    const id = req.params.id;
    // views の外のファイルを描画されないよう、英数字・-・_ だけを許可する
    if (!isSafeId(id)) return next();
    res.render(`other/${target}/${id}`);
  });
});

module.exports = router;
