const express = require("express");
const router = express.Router();
const path = require("path");
const { renderApp, toolBackHref } = require("../server/app-back.js");
const { isSafeId } = require("../server/safe-id.js");
const { CHANNELS, pickChannel } = require("../server/solidcraft.js");
const { getAbemaUrl } = require("../server/abema.js");
const ai = require("../server/ai.js");
const { createRateLimiter } = require("../server/rate-limit.js");
const { clientIp } = require("../server/client-ip.js");
const wrap = require("../server/async-handler.js");

function positiveIntEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}
const aiWindowMs = positiveIntEnv("AI_RATE_WINDOW_SEC", 60) * 1000;
const aiModelLimiter = createRateLimiter({ windowMs: aiWindowMs, max: positiveIntEnv("AI_MODELS_RATE_LIMIT", 30) });
const aiChatLimiter = createRateLimiter({ windowMs: aiWindowMs, max: positiveIntEnv("AI_CHAT_RATE_LIMIT", 10) });

function aiRateLimit(kind) {
  const limiter = kind === "chat" ? aiChatLimiter : aiModelLimiter;
  return (req, res, next) => {
    const result = limiter(clientIp(req));
    if (!result.allowed) {
      res.set("Retry-After", String(result.retryAfterSec));
      return res.status(429).json({ ok: false, code: "rate_limit", error: "短時間に送信しすぎです。少し待ってからもう一度お試しください。" });
    }
    next();
  };
}

// AI Chat API (APIキーは環境変数またはリクエストヘッダーから受け取る。サーバーから秘密情報は返さない)
// 上流への expensive な接続を連打で使い切られないよう、IP ごとに制限する。
router.get("/tool/ai/api/models", aiRateLimit("models"), wrap(async (req, res) => {
  res.set("Cache-Control", "private, max-age=60");
  const suppliedKey = req.headers["x-ai-api-key"] || undefined;
  if (!ai.hasKey(suppliedKey)) {
    return res.status(503).json({ ok: false, code: "not_configured", error: "AI_API_KEY を設定するか、APIキーを入力してください。" });
  }
  try { const data = await ai.getModels(suppliedKey); res.json({ ok: true, models: data.models, regions: data.regions, defaultModel: data.defaultModel, fallback: !!data.fallback }); }
  catch (e) { console.error("[ai] models route:", e.message || e); res.status(502).json({ ok: false, error: "モデル一覧を取得できませんでした。AI_API_KEYの設定を確認してください。" }); }
}));
router.post("/tool/ai/api/chat", aiRateLimit("chat"), express.json({ limit: "64kb" }), wrap(async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  try { const out = await ai.chat(req.body, req.headers["x-ai-api-key"] || undefined); res.status(out.status).json(out.json); }
  catch (e) { console.error("[ai] chat route:", e.message || e); res.status(500).json({ ok: false, code: "server", error: "サーバーでエラーが発生しました。" }); }
}));
router.use("/tool/ai/api", (err, req, res, next) => {
  if (err && (err.type === "entity.too.large" || err.status === 413)) return res.status(413).json({ ok:false, code:"too_large", error:"送信する内容が大きすぎます。" });
  if (err && err.status === 400) return res.status(400).json({ ok:false, code:"bad_request", error:"リクエストの形式が正しくありません。" });
  next(err);
});

// Utopia Proxy (SSRF対策付きHTTPプロキシ)
// 既定では停止。UTOPIA_PROXY=on で上流スクリプトを除いた閲覧専用モード、
// UTOPIA_PROXY=on-unsafe で同一オリジンでの上流スクリプト実行を許可する(自己責任)。
router.use("/pro/utopia", (req, res, next) => (
    ["on", "on-unsafe"].includes(String(process.env.UTOPIA_PROXY || "").trim().toLowerCase())
        ? next()
        : res.status(404).type("text/plain; charset=utf-8").send("Utopia Proxy は、安全のため停止しています。")
));
router.use("/pro/utopia", require("../server/utopia.js").router);
router.get("/pro/utopia", (req, res) => res.render("tools/pro/utopia"));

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
