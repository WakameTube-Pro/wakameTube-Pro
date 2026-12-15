const express = require("express");
const router = express.Router();
const path = require("path");
const { isSafeId } = require("../server/safe-id.js");

router.get("/", (req, res) => {
  res.render("tools/home");
});

router.get("/page/:id", (req, res, next) => {
  if (!isSafeId(req.params.id)) return next();
  res.render(`sandbox/page/${req.params.id}`);
});

module.exports = router;