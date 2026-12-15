const express = require("express");
const router = express.Router();
const path = require("path");
const http = require('http');
const { isVideoId } = require("../../server/safe-id.js");

router.get("/mode/:id", (req, res) => {
  const mode = req.query.mode;
  const videoId = req.params.id;
  if (!isVideoId(videoId)) return res.status(400).send('videoIDが正しくありません');
  if (mode === 'normal') {
    res.redirect(`/wkt/watch/${videoId}`);
  } else if (mode === 'edu') {
    res.redirect(`/wkt/yt/edu/${videoId}`);
  } else if (mode === 'nocookie') {
    res.redirect(`/wkt/yt/nocookie/${videoId}`);
  } else {
    res.redirect(`/wkt/watch/${videoId}`);
  }
});

module.exports = router;