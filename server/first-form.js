"use strict";
// 名前のお知らせ(/notice)を、それぞれのブラウザに最初の1回だけ見せる。見せたことは Cookie で覚える。
// 環境変数 FIRST_FORM=off で、自動で出すのをやめられる(/notice は開ける)。
const MAX_AGE_SEC = 60 * 60 * 24 * 400; // ブラウザが許す最長(約400日)
// 表示は2027年2月の終わり(日本時間)まで
const NOTICE = "wkt_notice1";
const NOTICE_END = Date.parse("2027-03-01T00:00:00+09:00");

function cookieHeaders(req, name) {
    const base = `Path=/; HttpOnly; Max-Age=${MAX_AGE_SEC}`;
    if (!req.secure) return [`${name}=1; ${base}; SameSite=Lax`];
    return [`${name}=1; ${base}; Secure; SameSite=None`, `${name}_p=1; ${base}; Secure; SameSite=None; Partitioned`];
}

const trim = (p) => p.toLowerCase().replace(/\/+$/, "");

// 「サイトへ進む」の行き先。このサイトの中だけにする(外のサイトへは飛ばさない)
function safeNext(value) {
    try {
        const u = new URL(String(value || "/wkt"), "http://local");
        const next = u.pathname + u.search;
        if (u.origin === "http://local" && !next.startsWith("//") && trim(u.pathname) !== "/notice") return next;
    } catch { /* URL として読めなければ、ホームへ */ }
    return "/wkt";
}

// ログインの確認より後ろに置くこと
module.exports = (isTargetPage) => (req, res, next) => {
    if (req.method !== "GET") return next();
    if (trim(req.path) === "/notice") {
        res.set("Cache-Control", "no-store");
        res.append("Set-Cookie", cookieHeaders(req, NOTICE));
        return res.render("home/notice", { next: safeNext(req.query.next) });
    }
    const seen = (name) => req.cookies[name] || req.cookies[`${name}_p`];
    const show = !seen(NOTICE) && Date.now() < NOTICE_END;
    const mode = req.get("sec-fetch-mode");
    // 画面を開くとき以外(fetch・画像など)と、ページの中の枠(/wkt/back/…)は、そのまま通す
    if (!show || process.env.FIRST_FORM === "off" || (mode && mode !== "navigate") || !isTargetPage(req) || /^\/wkt\/back(\/|$)/i.test(req.path)) return next();
    res.set("Cache-Control", "no-store");
    res.redirect(302, `/notice?next=${encodeURIComponent(req.originalUrl)}`);
};
