const axios = require("axios");
const express = require("express");
const router = express.Router();
const { safeAxiosOptions } = require("../../server/safe-url.js");
const { stripActiveContent } = require("../../server/utopia.js");
const wrap = require("../../server/async-handler.js");

const BASE = "https://wakameblog.glitch.me";

async function fetchBlog(path) {
  try {
    const response = await axios.get(BASE + path, safeAxiosOptions({ timeout: 8000, maxContentLength: 2 * 1024 * 1024 }));
    return typeof response.data === "string" ? response.data : null;
  } catch (error) {
    console.error("[blog] fetch failed:", error.message);
    return null;
  }
}

async function Getblog(blogId, part) {
  return fetchBlog(`/${encodeURIComponent(part)}/${encodeURIComponent(blogId)}.html`);
}

async function GetblogList(part) {
  return fetchBlog(`/${encodeURIComponent(part)}.html`);
}

// 上流のブログHTMLは、このサイトのログイン後オリジンでそのまま動かさない。
// sandbox で opaque origin にし、script/object/frame/フォーム/通信を止める。
// リンクや画像・スタイルは残しつつ、上流のスクリプトだけを除去する。
function sendBlogHtml(res, html) {
  res.set("Content-Security-Policy", "sandbox allow-popups allow-popups-to-escape-sandbox; script-src 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'; connect-src 'none'");
  res.set("X-Content-Type-Options", "nosniff");
  res.type("text/html; charset=utf-8").send(stripActiveContent(html));
}

router.get('/blog/:id', wrap(async (req, res) => {
  const blogData = await Getblog(req.params.id, "blog");
  if (blogData) {
    sendBlogHtml(res, blogData);
  } else {
    res.status(502).send('ブログ記事の取得に失敗しました');
  }
}));

router.get('/l/:id', wrap(async (req, res) => {
  const blogData = await GetblogList(req.params.id);
  if (blogData) {
    sendBlogHtml(res, blogData);
  } else {
    res.status(502).send('ブログ記事の取得に失敗しました');
  }
}));

module.exports = router;
module.exports.sendBlogHtml = sendBlogHtml;
