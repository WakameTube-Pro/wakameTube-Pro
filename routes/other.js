const express = require("express");
const router = express.Router();
const path = require("path");
const fs = require("fs");
const { isSafeId } = require("../server/safe-id.js");
const wrap = require("../server/async-handler.js");

// 対応させたいパスのリスト
const targets = ["sia", "xerox", "wista", "nkys", "uow", "labo5", "player", "min", "yuto"];

// キャッシュ用の変数と24時間の有効期限設定 (コンテナ生存期間用)
let tvCache = { data: null, timestamp: 0 };
const CACHE_TTL = 24 * 60 * 60 * 1000; // 24時間 (ミリ秒)
const GITHUB_RAW_URL = "https://raw.githubusercontent.com/toka-kun/Education/refs/heads/main/apis/hlsUrls.json";
const JAPAN_TV_PATH = path.join(__dirname, "../server/japan-tv-channels.json");
let japanTvData = {};
try { japanTvData = JSON.parse(fs.readFileSync(JAPAN_TV_PATH, "utf8")); } catch (e) { console.warn("日本TVチャンネルデータの読み込みに失敗:", e.message); }

router.get("/", (req, res) => {
  res.render("other/home");
});

// X
router.use("/x", require("../controllers/other/x"));

// Twitch (ライブ/カテゴリー/チャンネル/VOD/クリップ)
router.use("/ttv", require("../controllers/other/twitch"));

// ニコニコ動画 (検索・ランキング・動画情報・公式プレイヤー)
router.use("/nico", require("../controllers/other/nico"));

// 無料APIハブのカタログ
router.get("/apis", (req, res) => { res.set("Cache-Control", "private, max-age=600"); res.render("other/apis/home", { apis: require("./api-hub").catalog || [] }); });

// portals.ejs はリポジトリに存在しないため、既存のTV一覧へ案内する。
// (見つからないテンプレートを描画して500/404にするより、利用者を実際のページへ送る)
router.get("/tv/portals", (req, res) => {
  res.set("Cache-Control", "private, max-age=3600");
  res.redirect(302, "/other/tv");
});

// TV専用ルーティング（キャッシュとデータフェッチ）
router.get("/tv", wrap(async (req, res) => {
  const now = Date.now();

  // キャッシュがない、または24時間経過している場合にフェッチ
  if (!tvCache.data || now - tvCache.timestamp > CACHE_TTL) {
    try {
      const response = await fetch(GITHUB_RAW_URL, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error("HLS Data HTTP " + response.status);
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
  const mergedData = { ...(tvCache.data || {}) };
  for (const [key, val] of Object.entries(japanTvData)) if (!mergedData[key]) mergedData[key] = val;
  res.render("other/tv/home", { tvData: JSON.stringify(mergedData) });
}));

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
