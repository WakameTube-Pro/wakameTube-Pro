"use strict";
// ライト / ダーク切り替えを、画面へ自動で入れる(各 ejs には書かない。新しい画面を作っても、忘れずに済む)。
//
// 入れるもの(public/js/wkt-theme.js・public/css/wkt-theme.css は、tools/build_theme_css.py で作る):
//   1. <head> の先頭に、切り替えの script と CSS (描画の前に色を決めるため、いちばん先頭)
//   2. Tailwind の script の直後に、dark: をクラスで切り替える設定 (Tailwind は、設定を読み込みの後に書く決まり)
// 入れる画面: Tailwind で作ってある画面(tailwindcss.js を読み込んでいるもの)だけ。
//   独自のCSSで作ってある画面(チャット・ゲーム・ほかのサイトの画面など)は、色を差し替えても整わないので入れない。
const SKIP_VIEWS = [
    /^other\//, // ほかのサイトを取り込んだ画面(それぞれの見た目がある)
    /^game\/games\//, // ゲーム本体
    /^sandbox\//,
    /^tools\/(solidcraft|abema)/, // 独自の暗い配色の画面(暗いツールを埋め込んでいる)。ライトにすると文字が読めなくなる
    /^home\/index/, // 入口の表紙ページ(今までどおり、端末の設定に従う)
    /^chat\//, // 独自のCSS
    /^tube\/back\/comment/, // コメント欄: ページの中に文字として差し込まれる(単独の画面ではない)
];

const HEAD_TAGS = '<script src="/js/wkt-theme.js"></script><link rel="stylesheet" href="/css/wkt-theme.css"><script src="/js/wkt-xmas.js"></script><script src="/js/wkt-shogatsu.js"></script><script src="/js/wkt-winter.js"></script>'; // wkt-xmas.js・wkt-shogatsu.js・wkt-winter.js は季節の飾り
const TAILWIND = /<script\b[^>]*\bsrc=["']\/js\/tailwindcss\.js["'][^>]*>\s*<\/script>/i;
const TAILWIND_CONFIG = '<script>window.tailwind&&(tailwind.config=Object.assign(tailwind.config||{},{darkMode:"class"}))</script>';
const HEAD_OPEN = /<head\b[^>]*>/i;
const HTML_OPEN = /<html\b[^>]*>/i; // 関連動画の枠(iframe)の中身のように、<head> を書いていない画面もある

function themed(view) {
    const v = String(view).replace(/^\/+/, "");
    return !SKIP_VIEWS.some((re) => re.test(v));
}

// 描画した HTML に、切り替えを入れる。対象でない HTML は、そのまま返す
function inject(html) {
    if (typeof html !== "string" || !TAILWIND.test(html) || html.includes("/js/wkt-theme.js")) return html;
    // 入れる場所: <head> の直後 → なければ <html> の直後 → それも無ければ、先頭
    const open = HEAD_OPEN.test(html) ? HEAD_OPEN : HTML_OPEN.test(html) ? HTML_OPEN : null;
    const withTags = open ? html.replace(open, (m) => m + HEAD_TAGS) : HEAD_TAGS + html;
    return withTags.replace(TAILWIND, (m) => m + TAILWIND_CONFIG);
}

// res.render を包む。render(view) / render(view, cb) / render(view, data) / render(view, data, cb) のどれでも同じように動く
function middleware(req, res, next) {
    const original = res.render.bind(res);
    res.render = (view, options, callback) => {
        if (typeof options === "function") { callback = options; options = undefined; }
        if (!themed(view)) return original(view, options, callback);
        return original(view, options, (err, html) => {
            if (err) return callback ? callback(err) : req.next(err);
            html = inject(html);
            return callback ? callback(null, html) : res.send(html);
        });
    };
    next();
}

module.exports = { middleware, inject, themed };
