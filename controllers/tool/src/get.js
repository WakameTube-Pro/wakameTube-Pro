const axios = require('axios');
const express = require("express");
const router = express.Router();
const { assertPublicHttpUrl, safeAxiosOptions } = require("../../../server/safe-url.js");
const wrap = require("../../../server/async-handler.js");

const user_agent = process.env.USER_AGENT || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.198 Safari/537.36";

function escapeHTML(html) {
    return String(html).replace(/&/g, "&amp;")
               .replace(/</g, "&lt;")
               .replace(/>/g, "&gt;")
               .replace(/"/g, "&quot;")
               .replace(/'/g, "&#039;");
}

// パスの :Url を元のURLに戻す。
// Express が :Url を一度デコード済みなので、ここで再度 decodeURIComponent すると
// URL に含まれる %25 などが壊れる。ここではドメインの戻しだけを行う。
function decodeTargetUrl(Url) {
    if (typeof Url !== "string" || !Url) return null;
    return Url.replace(/\.wakame02\./g, '.');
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
    // axios の HTTP エラーは error.response.status に入る。safe-url の拒否は
    // error.status (400) に入るので、両方を読み、予期しない失敗は 502 にする。
    const upstreamStatus = error && error.response && Number(error.response.status);
    const status = Number.isInteger(upstreamStatus) && upstreamStatus >= 400 && upstreamStatus < 600
        ? upstreamStatus
        : (error && Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 502);
    // error.message をそのままHTMLに入れない (URLなどユーザー入力が含まれることがある)
    res.status(status).send(`<h1>エラー: ${escapeHTML(error && error.message)}</h1>`);
}

// 取り込んだ HTML の a 要素だけを書き換える。href が二重引用符でなくても
// (シングル引用符・引用符なし)対応し、本文や他の属性を壊さない。
function rewriteAnchorHrefs(html, baseUrl) {
    return String(html || "").replace(/<a\b[^>]*>/gi, (tag) => tag.replace(
        /(\shref\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
        (match, prefix, doubleQuoted, singleQuoted, unquoted) => {
            const value = doubleQuoted !== undefined ? doubleQuoted : singleQuoted !== undefined ? singleQuoted : unquoted;
            let absoluteUrl;
            try {
                const parsed = new URL(value, baseUrl);
                if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return match;
                absoluteUrl = parsed.href;
            } catch (e) {
                return match;
            }
            const replacedAbsoluteUrl = absoluteUrl.replace(/\./g, '.wakame02.');
            const encoded = encodeURIComponent(replacedAbsoluteUrl);
            return `${prefix}"/tools/html/get/${encoded}"`;
        }
    ));
}

router.get('/gethtml/:Url', wrap(async (req, res) => {
  const url = decodeTargetUrl(req.params.Url);
  if (!url) {
    return res.status(400).send('URLが入力されていません');
  }
  try {
    assertPublicHttpUrl(url);
    const response = await fetchPage(url);
    // ソース表示用の外部 prettify スクリプトも、不透明なオリジンでのみ動かす。
    res.set("Content-Security-Policy", "sandbox allow-scripts allow-forms allow-popups allow-modals; script-src 'unsafe-inline' https://cdn.jsdelivr.net; connect-src 'none'; object-src 'none'");
    res.set("X-Content-Type-Options", "nosniff");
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
}));

router.get('/get/:Url', wrap(async (req, res) => {
  const url = decodeTargetUrl(req.params.Url);
  if (!url) {
    return res.status(400).send('URLが入力されていません');
  }
  try {
    const baseUrl = assertPublicHttpUrl(url);
    const response = await fetchPage(url);
    const html = rewriteAnchorHrefs(response.data, baseUrl);
    // 取得したページは他人のHTMLなので、このサイトとは別の「無関係なオリジン」として動かす。
    // (sandbox に allow-same-origin を付けない = ページ内のスクリプトからこのサイトのAPIやCookieに触れない)
    // さらに、外部スクリプトからの同一オリジンAPIへの通信と object 要素も止める。
    res.set("Content-Security-Policy", "sandbox allow-scripts allow-forms allow-popups allow-modals; script-src 'unsafe-inline' https: http: blob:; connect-src 'none'; object-src 'none'");
    res.set("X-Content-Type-Options", "nosniff");
    res.send(html);
    } catch (error) {
        sendError(res, error);
    }
}));

module.exports = router;
// テスト用に純粋な変換関数も公開する
module.exports.decodeTargetUrl = decodeTargetUrl;
module.exports.rewriteAnchorHrefs = rewriteAnchorHrefs;
