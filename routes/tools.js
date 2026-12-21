const express = require("express");
const router = express.Router();
const path = require("path");
const { renderApp, toolBackHref } = require("../server/app-back.js");
const { isSafeId } = require("../server/safe-id.js");
const { CHANNELS, pickChannel } = require("../server/solidcraft.js");
const { getAbemaUrl } = require("../server/abema.js");

// --- ホーム画面 ---
router.get("/", (req, res) => {
  res.render("tools/home");
});

// --- 埋め込み画面 ---
router.get("/emb", (req, res) => {
  res.render("tools/emb");
});

// SolidCraft (パラメトリック3D CAD)。GitHub の公式 Web 版を、開くたびに読み込んで表示する(サイトには同梱しない)。
// ?ch=stable|rc|edge で版を選ぶ(許可リスト以外は安定版)。
router.get("/solidcraft", (req, res) => {
  res.render("tools/solidcraft", { channels: CHANNELS, current: pickChannel(req.query.ch) });
});

// Choco-Abema (ABEMAを見るためのプロキシ)。サイトには同梱せず、利用者が自分でデプロイした
// Choco-Abema の公開URL(環境変数 ABEMA_URL)へ、新しいタブで開くリンクを出す。未設定なら設定の手順を案内する。
router.get("/abema", (req, res) => {
  // ログインが必要なページなので、CDN(共有キャッシュ)には載せない。設定を変えたらすぐ反映されるよう、ブラウザにも残さない
  res.set("Cache-Control", "no-store");
  res.render("tools/abema", { abemaUrl: getAbemaUrl() });
});

// tool
router.get("/tool/:id", (req, res, next) => {
  const id = req.params.id;
  if (!isSafeId(id)) return next();
  // 取り込んだツールは、プロキシ・ゲームと同じ枠(戻る・全画面オン付き)の中に iframe で表示する。
  // 枠の中身(?frame=1)は、ボタンなしでツール本体だけを返す。
  if (toolBackHref(id) && req.query.frame !== "1") {
    return res.render("tools/frame", { src: `/tools/tool/${encodeURIComponent(id)}?frame=1` });
  }
  renderApp(res, next, `tools/tool/${id}`, null);
});

// pro
router.get("/pro/:id", (req, res, next) => {
  if (!isSafeId(req.params.id)) return next();
  res.render(`tools/pro/${req.params.id}`);
});

// --- コントローラー ---
router.use("/inv", require("../controllers/tool/src/inv"));
router.use("/html", require("../controllers/tool/src/get"));

module.exports = router;
