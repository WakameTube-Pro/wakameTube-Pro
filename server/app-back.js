"use strict";
// わかめtube Pro に取り込んだ単体アプリ(views/game/games/・views/tools/tool/ の HTML)に「戻る」リンクを付ける。
// アプリの HTML ファイルは変更せず、描画結果の </body> の直前にリンクを差し込む。
// iframe の中で開かれた場合(ゲーム一覧の画面から読み込まれた場合)は、外側の画面に戻るボタンがあるので消す。

// 取り込んだゲーム (ゲーム一覧 views/game/home.ejs の「わかめtube Pro 収録ゲーム」と同じ)
const IMPORTED_GAME_IDS = new Set([
    "uno", "shogi", "othello-ultimate", "typing-dojo", "base-count", "ramen-clicker",
    "revolution", "neko-battle", "needle-hunter", "planet-sphere", "industrial-city",
    "kogyo-game", "ai-company", "japan-life", "tetsu-no-kokoro", "touhou-gekkoku", "underbones", "juhachikin", "white-action", "gun-world", "neon-survivor", "song-typing",
]);

// 取り込んだツール (ツール一覧 views/tools/home.ejs の新しいセクションと同じ)
const IMPORTED_TOOL_IDS = new Set([
    "crypto-ide", "editor-3d", "video-to-scratch", "color-picker", "url-viewer",
    "text-split", "text-delete", "text-newline", "text-to-file", "mojibake-gen",
    "otf-charlist", "otf-binary", "plte-generator", "mp3-timer", "scratch-editor", "media-loop",
]);

const GAME_LIST_HREF = "/game";
const TOOL_LIST_HREF = "/tools";

const BACK_LINK_STYLE = [
    "position:fixed", "top:12px", "left:12px", "z-index:2147483647",
    "display:inline-flex", "align-items:center", "padding:8px 14px",
    "border-radius:8px", "background:#2563eb", "color:#fff",
    "font:600 14px/1.2 system-ui,-apple-system,'Hiragino Sans',sans-serif",
    "text-decoration:none", "box-shadow:0 2px 8px rgba(0,0,0,.35)",
].join(";");

function backLinkHtml(href) {
    return `<a id="wkt-back-link" href="${href}" style="${BACK_LINK_STYLE}">← 戻る</a>` +
        `<script>if(window.top!==window.self){var l=document.getElementById("wkt-back-link");if(l)l.remove();}</script>`;
}

// 取り込んだアプリなら戻り先のパスを返す。対象外(既存のページ)は null。
function gameBackHref(id) {
    return IMPORTED_GAME_IDS.has(id) ? GAME_LIST_HREF : null;
}

function toolBackHref(id) {
    return IMPORTED_TOOL_IDS.has(id) ? TOOL_LIST_HREF : null;
}

function hostOf(req) {
    try { return new URL("http://" + ((req && req.get("host")) || "")).hostname.toLowerCase(); } catch { return ""; }
}

// 取り込んだアプリのHTMLに登場する外部オリジンを集める。
// port も保持する。自分のオリジンは connect-src / form-action から除外する。
// 通常の同梱アプリでは、この除外に加えて CSP の 'self' を許可し、
// 同一オリジンの API・画像・WebSocket を使えないようにしない。
function externalOrigins(html, selfHost) {
    const origins = new Set();
    const re = /\b((?:https|wss)):\/\/([A-Za-z0-9.-]+)(?::(\d{1,5}))?/gi;
    let m;
    while ((m = re.exec(String(html || "")))) {
        const host = m[2].toLowerCase();
        if (selfHost && (host === selfHost || host.endsWith("." + selfHost))) continue;
        const port = m[3] ? `:${m[3]}` : "";
        origins.add(`${m[1].toLowerCase()}://${host}${port}`);
    }
    return [...origins].sort();
}

function appCsp(html, selfHost, secure = false, options = {}) {
    // 同梱のゲーム・ツールは自サイトの API や静的ファイルを普通に使う。
    // そのため既定では 'self' を残す。外部から取得した単体 HTMLだけは
    // { allowSameOrigin: false } を指定して、同一オリジンへの接続・送信を拒否する。
    const allowSameOrigin = typeof options === "boolean" ? options : options.allowSameOrigin !== false;
    const origins = externalOrigins(html, selfHost);
    const connectSources = [
        ...(allowSameOrigin ? ["'self'"] : []),
        ...origins,
        "data: blob:",
    ];
    const formSources = [
        ...(allowSameOrigin ? ["'self'"] : []),
        ...origins.filter((origin) => /^https?:\/\//.test(origin)),
    ];
    // ゲーム・ツールは既存の外部CDNを利用するので script-src は広く残す。
    // connect-src / form-action だけを、利用するオリジンに絞る。
    return [
        "script-src 'unsafe-inline' 'self' https: http: blob: data:",
        `connect-src ${connectSources.join(" ") || "'none'"}`,
        `form-action ${formSources.join(" ") || "'none'"}`,
        "object-src 'none'",
        // ローカルのhttp開発サーバーまでHTTPSへ upgradeしない。
        // HTTPSの応答では、server.js の共通CSPと同じ directive を維持する。
        ...(secure ? ["upgrade-insecure-requests"] : []),
    ].join("; ");
}

function setAppCsp(req, res, html, options) {
    res.set("Content-Security-Policy", appCsp(html, hostOf(req), Boolean(req && req.secure), options));
}

// res.render の代わりに使う。戻り先があれば、描画結果にリンクを差し込んで返す。
function renderApp(res, next, view, backHref) {
    res.render(view, (err, html) => {
        if (err) return next(err);
        const req = res.req;
        setAppCsp(req, res, html);
        if (!backHref) return res.send(html);
        const snippet = backLinkHtml(backHref);
        const idx = html.toLowerCase().lastIndexOf("</body>");
        res.send(idx === -1 ? html + snippet : html.slice(0, idx) + snippet + html.slice(idx));
    });
}

module.exports = { renderApp, gameBackHref, toolBackHref, externalOrigins, appCsp, setAppCsp, hostOf };
