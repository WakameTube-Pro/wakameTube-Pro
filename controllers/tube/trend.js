const express = require("express");
const router = express.Router();
const trendSource = require("../../server/trend-source.js");
const wrap = require("../../server/async-handler.js");

const TTL_SEC = 600; // 10分
const CACHE_CONTROL = `private, max-age=${TTL_SEC}`;

router.get("/", wrap(async (req, res) => {
    const data = await trendSource.get();
    res.setHeader("Cache-Control", CACHE_CONTROL);
    res.render("tube/trend.ejs", data);
}));

module.exports = router;
