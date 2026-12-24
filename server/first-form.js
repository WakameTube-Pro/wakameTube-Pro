"use strict";
// 更新後、それぞれのブラウザに、最初の1回だけアンケート(/form)を見せる。見せたことは Cookie で覚える。
// 別のアンケートを、もう一度全員に出すときは、views/home/form.ejs の src を差し替えて、COOKIE の数字を増やす。
// 環境変数 FIRST_FORM=off で、自動で出すのをやめられる(/form は開ける)。
const COOKIE = "wkt_form1";
const MAX_AGE_SEC = 60 * 60 * 24 * 400; // ブラウザが許す最長(約400日)

// Cookie の付け方は server/auth.js と同じ(別サイトの iframe の中でも残るように Partitioned 版も出す)
function cookieHeaders(req) {
    const base = `Path=/; HttpOnly; Max-Age=${MAX_AGE_SEC}`;
    if (!req.secure) return [`${COOKIE}=1; ${base}; SameSite=Lax`];
    return [`${COOKIE}=1; ${base}; Secure; SameSite=None`, `${COOKIE}_p=1; ${base}; Secure; SameSite=None; Partitioned`];
}

const trim = (p) => p.toLowerCase().replace(/\/+$/, "");

// 「サイトへ進む」の行き先。このサイトの中だけにする(外のサイトへは飛ばさない)
function safeNext(value) {
    try {
        const u = new URL(String(value || "/wkt"), "http://local");
        const next = u.pathname + u.search;
        if (u.origin === "http://local" && !next.startsWith("//") && trim(u.pathname) !== "/form") return next;
    } catch { /* URL として読めなければ、ホームへ */ }
    return "/wkt";
}

// ログインの確認より後ろに置くこと
module.exports = (isTargetPage) => (req, res, next) => {
    if (req.method !== "GET") return next();
    if (trim(req.path) === "/form") {
        res.set("Cache-Control", "no-store");
        res.append("Set-Cookie", cookieHeaders(req));
        return res.render("home/form", { next: safeNext(req.query.next) });
    }
    const seen = req.cookies[COOKIE] || req.cookies[`${COOKIE}_p`];
    const mode = req.get("sec-fetch-mode");
    // 画面を開くとき以外(fetch・画像など)と、ページの中の枠(/wkt/back/…)は、そのまま通す
    if (seen || process.env.FIRST_FORM === "off" || (mode && mode !== "navigate") || !isTargetPage(req) || /^\/wkt\/back(\/|$)/i.test(req.path)) return next();
    res.set("Cache-Control", "no-store");
    res.redirect(302, `/form?next=${encodeURIComponent(req.originalUrl)}`);
};
