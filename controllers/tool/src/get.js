const axios = require('axios');
const express = require("express");
const router = express.Router();
const { assertPublicHttpUrl, safeAxiosOptions } = require("../../../server/safe-url.js");

const user_agent = process.env.USER_AGENT || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.198 Safari/537.36";

function escapeHTML(html) {
    return String(html).replace(/&/g, "&amp;")
               .replace(/</g, "&lt;")
               .replace(/>/g, "&gt;")
               .replace(/"/g, "&quot;")
               .replace(/'/g, "&#039;");
}

// パスの :Url を元のURLに戻す。失敗したら null
function decodeTargetUrl(Url) {
    try {
        return decodeURIComponent(Url).replace(/\.wakame02\./g, '.');
    } catch (e) {
        return null; // %が壊れているなど
    }
}

// 取得先のページを文字列で取得する (内部ネットワークへの接続は safe-url が止める)
async function fetchPage(url) {
    return axios.get(url, safeAxiosOptions({
        responseType: 'text',
        transformResponse: [(d) => d], // JSONでも勝手にオブジェクトにしない (文字列のまま扱う)
        headers: {
            'User-Agent': user_agent,
            'Accept-Language': 'ja;q=1.0,en;q=0.5',
            'Accept-Encoding': 'gzip, deflate, br',
            'Connection': 'keep-alive',
        }
    }));
}

function sendError(res, error) {
    const status = error && error.status ? error.status : 500;
    // error.message をそのままHTMLに入れない (URLなどユーザー入力が含まれることがある)
    res.status(status).send(`<h1>エラー: ${escapeHTML(error && error.message)}</h1>`);
}

router.get('/gethtml/:Url', async (req, res) => {
  const url = decodeTargetUrl(req.params.Url);
  if (!url) {
    return res.status(400).send('URLが入力されていません');
  }
  try {
    assertPublicHttpUrl(url);
    const response = await fetchPage(url);
    res.send(`
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1">
                <title>View Source: ${escapeHTML(url)}</title>
                <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/google/code-prettify@master/loader/prettify.css">
                <style>
                    body {
                        color: #d4d4d4;
                        font-family: monospace;
                        margin: 0;
                        padding: 8px;
                    }
                    pre {
                        background-color: #252526;
                        padding: 5px;
                        border-radius: 5px;
                        overflow: auto;
                        white-space: pre-wrap;
                        word-break: break-word;
                        font-size: 12px;
                    }
                </style>
            </head>
            <body onload="PR.prettyPrint()">
                <pre class="prettyprint lang-html linenums">${escapeHTML(response.data)}</pre>
                <script src="https://cdn.jsdelivr.net/gh/google/code-prettify@master/loader/run_prettify.js?skin=sons-of-obsidian"></script>
            </body>
            </html>
        `);
    } catch (error) {
        sendError(res, error);
    }
});

router.get('/get/:Url', async (req, res) => {
  const url = decodeTargetUrl(req.params.Url);
  if (!url) {
    return res.status(400).send('URLが入力されていません');
  }
  try {
    const baseUrl = assertPublicHttpUrl(url);
    const response = await fetchPage(url);
    let html = response.data;
    html = html.replace(/<a\s+([\s\S]*?)href="([\s\S]*?)"([\s\S]*?)>([\s\S]*?)<\/a>/g, (match, beforeHref, url, afterHref, innerText) => {
      let absoluteUrl;

      try {
        if (url.startsWith('http') || url.startsWith('https')) {
          absoluteUrl = url;
        } else {
          absoluteUrl = new URL(url, baseUrl).href;
        }
      } catch (e) {
        console.error('Error parsing URL:', url, e);
        return match;
      }
      const replacedAbsoluteUrl = absoluteUrl.replace(/\./g, '.wakame02.');
      const encoded = encodeURIComponent(replacedAbsoluteUrl);
      return `<a ${beforeHref}href="/tools/html/get/${encoded}"${afterHref}>${innerText}</a>`;
    });
    // 取得したページは他人のHTMLなので、このサイトとは別の「無関係なオリジン」として動かす。
    // (sandbox に allow-same-origin を付けない = ページ内のスクリプトからこのサイトのAPIやCookieに触れない)
    res.append("Content-Security-Policy", "sandbox allow-scripts allow-forms allow-popups allow-modals");
    res.set("X-Content-Type-Options", "nosniff");
    res.send(html);
    } catch (error) {
        sendError(res, error);
    }
});

module.exports = router;
