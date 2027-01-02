"use strict";
// わかめtube Pro に取り込んだ単体アプリ(views/game/games/・views/tools/tool/ の HTML)に「戻る」リンクを付ける。
// アプリの HTML ファイルは変更せず、描画結果の </body> の直前にリンクを差し込む。
// iframe の中で開かれた場合(ゲーム一覧の画面から読み込まれた場合)は、外側の画面に戻るボタンがあるので消す。

// 取り込んだゲーム (ゲーム一覧 views/game/home.ejs の「わかめtube Pro 収録ゲーム」と同じ)
const IMPORTED_GAME_IDS = new Set([
    "uno", "shogi", "othello-ultimate", "typing-dojo", "base-count", "ramen-clicker",
    "revolution", "neko-battle", "needle-hunter", "planet-sphere", "industrial-city",
    "kogyo-game", "ai-company", "japan-life", "tetsu-no-kokoro", "touhou-gekkoku", "underbones", "juhachikin", "white-action", "gun-world", "neon-survivor", "song-typing", "shoga-casino",
]);

// 取り込んだツール (ツール一覧 views/tools/home.ejs の新しいセクションと同じ)
const IMPORTED_TOOL_IDS = new Set([
    "crypto-ide", "editor-3d", "video-to-scratch", "color-picker", "url-viewer",
    "text-split", "text-delete", "text-newline", "text-to-file", "mojibake-gen",
    "otf-charlist", "otf-binary", "plte-generator", "mp3-timer", "study-timer", "scratch-editor", "media-loop",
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

// res.render の代わりに使う。戻り先があれば、描画結果にリンクを差し込んで返す。
function renderApp(res, next, view, backHref) {
    res.render(view, (err, html) => {
        if (err) return next(err);
        if (!backHref) return res.send(html);
        const snippet = backLinkHtml(backHref);
        const idx = html.toLowerCase().lastIndexOf("</body>");
        res.send(idx === -1 ? html + snippet : html.slice(0, idx) + snippet + html.slice(idx));
    });
}

module.exports = { IMPORTED_GAME_IDS, renderApp, gameBackHref, toolBackHref };
