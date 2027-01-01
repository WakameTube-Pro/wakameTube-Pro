const axios = require("axios");
const express = require("express");
const router = express.Router();
const path = require("path");

router.get('/history', (req, res) => {
    res.render('tube/cl/history.ejs');
});

router.get('/fav', (req, res) => {
    res.render('tube/cl/fav.ejs');
});

router.get('/setting', (req, res) => {
    // setting.ejs は存在しないが、検索履歴ページに「サジェスト表示」の
    // 実際の設定があるため、そちらへ転送する。
    res.redirect(302, '/wkt/cl/shistory');
});

router.get('/shistory', (req, res) => {
    res.render('tube/cl/serhistory.ejs');
});

module.exports = router;