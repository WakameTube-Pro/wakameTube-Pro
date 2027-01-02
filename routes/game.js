const express = require("express");
const router = express.Router();
const { renderApp, gameBackHref } = require("../server/app-back.js");
const { isSafeId } = require("../server/safe-id.js");

router.get("/", (req, res) => {
  res.render("game/home", { offlineIds: [...require("../server/app-back.js").IMPORTED_GAME_IDS] });
});

router.get("/tw", (req, res) => {
  res.render("game/tw");
});

router.get("/games", (req, res) => {
  res.render("game/games/home");
});

// Minecraft HTML Edition: 単体の巨大なHTML(約30MB)。EJS には通さず、そのまま返す。
// 中身は GitHub の WakameTube-Pro/MINECRAFT-HTML_Edition (main の index.html) から取得する(server/minecraft-source.js)。
// 取得できない間(リポジトリにまだ無い・GitHub に届かない等)は、このサイトに同梱している minecraft.html を返す(1回だけ読んで覚える)。
// どちらを返したかは、レスポンスヘッダー X-Minecraft-Source (github / bundled) で分かる。
// 毎回ダウンロードさせないよう、ETag で「変わっていなければ 304」にする(ログイン後の画面なので private)。
// gzip 圧縮は、中身ごとに1回だけ作って使い回す(30MB を毎回圧縮すると、サーバーに約1秒の負荷がかかるため)。まだできていない間は、サイトの圧縮(compression)にまかせる。
const minecraftSource = require("../server/minecraft-source.js");
router.get("/games/minecraft", async (req, res, next) => {
  res.set("Cache-Control", "private, no-cache");
  let r;
  try { r = await minecraftSource.forEnv(process.env).get(); } catch (e) { r = { source: "bundled" }; }
  if (r.source !== "github") {
    try { r = await minecraftSource.bundled.get(); }
    catch (err) {
      if (err && err.code === "ENOENT") return res.status(503).type("text/plain; charset=utf-8").send("Minecraft HTML Edition を用意できませんでした。GitHub のリポジトリ(WakameTube-Pro/MINECRAFT-HTML_Edition)に index.html が無く、同梱ファイルもありません。");
      return next(err);
    }
  }
  res.set("X-Minecraft-Source", r.source);
  res.set("Vary", "Accept-Encoding");
  res.type("html");
  if (r.gzip && req.acceptsEncodings("gzip") === "gzip") {
    res.set("Content-Encoding", "gzip");
    res.set("ETag", minecraftSource.gzipEtag(r.etag));
    return res.send(r.gzip);
  }
  res.set("ETag", r.etag);
  res.send(r.body);
});

// song typing の練習文。public/game/ に置くと /game が /game/ へ転送されるので、ここで返す
router.get('/games/typing_kashi.txt', (req, res) => res.type('text/plain; charset=utf-8').sendFile(require('path').join(__dirname, '../views/game/games/typing_kashi.txt')));

router.get('/gunworld-count', (req, res) => res.set('Cache-Control', 'no-store').json({ players: require('../server/gunworld/count.js').get() }));

router.get('/sw.js', (req, res) => res.set({ 'Service-Worker-Allowed': '/game', 'Cache-Control': 'no-cache' }).sendFile(require('path').join(__dirname, '../server/game-sw.js')));

router.get('/games/:id', (req, res, next) => {
  const Id = req.params.id;
  if (!isSafeId(Id)) return next();
  renderApp(res, next, `game/games/${Id}`, gameBackHref(Id));
});

module.exports = router;
