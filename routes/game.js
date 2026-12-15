const express = require("express");
const router = express.Router();
const path = require("path");
const { renderApp, gameBackHref } = require("../server/app-back.js");
const { isSafeId } = require("../server/safe-id.js");

router.get("/", (req, res) => {
  res.render("game/home");
});

router.get("/tw", (req, res) => {
  res.render("game/tw");
});

router.get("/games", (req, res) => {
  res.render("game/games/home");
});

// Minecraft HTML Edition: 単体の巨大なHTML(約30MB)。EJS には通さず、そのまま返す。
// 毎回ダウンロードさせないよう、ETag で「変わっていなければ 304」にする(ログイン後の画面なので private)。
const MINECRAFT_FILE = path.join(__dirname, "..", "views", "game", "games", "minecraft.html");
router.get("/games/minecraft", (req, res, next) => {
  res.set("Cache-Control", "private, no-cache");
  res.sendFile(MINECRAFT_FILE, { dotfiles: "deny" }, (err) => {
    if (err && !res.headersSent) next(err);
  });
});

router.get('/games/:id', (req, res, next) => {
  const Id = req.params.id;
  if (!isSafeId(Id)) return next();
  renderApp(res, next, `game/games/${Id}`, gameBackHref(Id));
});

module.exports = router;
