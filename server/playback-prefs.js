"use strict";
// 「通常」再生(サーバーからストリームを取得して再生する方法)の設定。
//   ・最初に試すサーバーの優先順位
//   ・最初に選ぶ画質
// サーバーが動画ページを作るときに読むので、Cookie に保存する(設定画面 public/js/wkt-prefs.js が書く)。
//   wktServers … 優先順位。サーバー名を「.」でつなぐ。例: siawaseok.invidious
//                (書いていないサーバーは、既定の順で後ろに足す。知らない名前・重複は無視する)
//   wktQuality … auto / best / 1080 / 720 / 480 / 360 / 240 / 144
// どちらも無い(または正しくない)ときは、これまでどおりの動き(invidious から。画質は「統合」があれば統合)。

// 既定の順番 (public/js/wkt-player.js の SERVERS と同じ。ここを変えるときは両方そろえる)
const SERVERS = ["invidious", "acethinker", "freemake", "siawaseok", "rapidapi", "min-tube2-api"];
const QUALITIES = ["auto", "best", "1080", "720", "480", "360", "240", "144"];
const SERVERS_COOKIE = "wktServers";
const QUALITY_COOKIE = "wktQuality";

// Cookie の値 → { order: 全サーバーの並び, custom: 利用者が決めた順番があるか }
function parseServers(value) {
    const given = typeof value === "string" ? value.split(".") : [];
    const seen = new Set();
    const first = [];
    for (const s of given) {
        if (SERVERS.includes(s) && !seen.has(s)) { seen.add(s); first.push(s); }
    }
    return { order: first.concat(SERVERS.filter((s) => !seen.has(s))), custom: first.length > 0 };
}

// Cookie の値 → 画質の設定 (正しくなければ auto)
function parseQuality(value) {
    return typeof value === "string" && QUALITIES.includes(value) ? value : "auto";
}

// 画質名("1080p60" / "720p" / "344p29" など)から高さとfpsを取り出す。読み取れなければ height = 0
function parseQualityName(name) {
    const m = String(name || "").match(/(\d{3,4})p(\d{2,3})?/i);
    return m ? { height: Number(m[1]), fps: Number(m[2] || 0) } : { height: 0, fps: 0 };
}

function isHls(st) {
    return st.container === "m3u8" || /\.m3u8|manifest/.test(st.url || "");
}

// 設定した画質に一番近いストリームの番号を返す (決められなければ -1 = 今までの選び方に任せる)
//   auto : -1
//   best : 高さが最大のもの
//   数字 : その高さ以下で一番大きいもの。無ければ、それより上で一番小さいもの
//   同じ高さなら「統合」(映像+音声が1本) → fps が高い → mp4 の順
//   音声が1本も無いときは、映像だけのストリームを選ばない (音が出なくなるため)
function pickStreamIndex(streams, quality, opts) {
    if (!Array.isArray(streams) || !QUALITIES.includes(quality) || quality === "auto") return -1;
    const hasAudio = !opts || opts.hasAudio !== false;
    let cands = [];
    streams.forEach((st, i) => {
        if (!st || !st.url || isHls(st)) return;
        const q = parseQualityName(st.name);
        if (q.height <= 0) return;
        cands.push({
            i, h: q.height, fps: q.fps,
            combined: st.container === "統合" ? 1 : 0,
            mp4: String(st.container || "").toLowerCase() === "mp4" ? 1 : 0,
        });
    });
    if (!hasAudio) cands = cands.filter((c) => c.combined);
    if (!cands.length) return -1;
    let target;
    if (quality === "best") {
        target = Math.max(...cands.map((c) => c.h));
    } else {
        const limit = Number(quality);
        const below = cands.filter((c) => c.h <= limit);
        target = below.length ? Math.max(...below.map((c) => c.h)) : Math.min(...cands.map((c) => c.h));
    }
    const same = cands.filter((c) => c.h === target);
    same.sort((a, b) => (b.combined - a.combined) || (b.fps - a.fps) || (b.mp4 - a.mp4) || (a.i - b.i));
    return same[0].i;
}

// リクエストの Cookie から設定をまとめて取り出す
function fromRequest(req) {
    const c = (req && req.cookies) || {};
    const s = parseServers(c[SERVERS_COOKIE]);
    return { order: s.order, custom: s.custom, quality: parseQuality(c[QUALITY_COOKIE]) };
}

module.exports = {
    SERVERS, QUALITIES, SERVERS_COOKIE, QUALITY_COOKIE,
    parseServers, parseQuality, parseQualityName, pickStreamIndex, fromRequest,
};
