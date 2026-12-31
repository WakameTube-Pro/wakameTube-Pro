// ホームの「続きから見る」: 途中まで見た動画を、新しく見た順に並べて、すぐ再開できるようにする。
//   データは、すでにある2つ(新しく保存するものは無い)
//     wktProgress          … 動画ごとの再生位置 { 動画ID: { t: 秒, d: 長さ, u: 最後に見た時刻 } }  (wkt-player.js が保存。見終わると t === d)
//     wakametubehistory    … 閲覧履歴 (タイトル・チャンネル名を使う)
// 純粋な関数は WktResumeLogic に出してある (ブラウザの外からでもテストできる)。
(function () {
    "use strict";
    var ID_RE = /^[A-Za-z0-9_-]{11}$/;

    // 続きがある動画を、最大 max 本。履歴に無い動画(タイトルが分からないもの)は出さない。
    // 見ていた位置が先頭すぐ・終わりすぐのものは、続きとは言えないので出さない
    function pickResume(history, progress, max) {
        if (!Array.isArray(history) || !progress || typeof progress !== "object") return [];
        var seen = Object.create(null), out = [];
        history.forEach(function (h, order) {
            if (!h || h.type || typeof h.videoId !== "string" || !ID_RE.test(h.videoId) || seen[h.videoId]) return;
            seen[h.videoId] = true;
            var p = progress[h.videoId];
            if (!p || !(p.d > 0) || !(p.t >= 5) || p.t > p.d - 10) return;
            out.push({
                videoId: h.videoId, title: String(h.videoTitle || h.title || ""), channel: String(h.channelName || ""),
                t: Math.floor(p.t), d: Math.floor(p.d), pct: Math.max(1, Math.min(99, Math.round(p.t / p.d * 100))),
                u: Number(p.u) || 0, order: order,
            });
        });
        out.sort(function (a, b) { return b.u - a.u || a.order - b.order; });
        return out.slice(0, max > 0 ? max : 6);
    }

    function clock(sec) {
        sec = Math.max(0, Math.floor(Number(sec) || 0));
        var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
        return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
    }

    var Logic = { pickResume: pickResume, clock: clock };
    if (typeof module !== "undefined" && module.exports) module.exports = Logic;
    if (typeof window !== "undefined") window.WktResumeLogic = Logic;
    if (typeof document === "undefined") return;

    // ================= ブラウザ側 =================
    function jsonOf(key, fallback) {
        try { var v = JSON.parse(localStorage.getItem(key)); return v === null || v === undefined ? fallback : v; } catch (e) { return fallback; }
    }
    // 履歴の文字は、保存するときにエスケープしてある(&amp; など)。元の文字に戻してから、textContent で入れる(HTMLとしては解釈しない)
    function plain(s) { return new DOMParser().parseFromString(String(s), "text/html").documentElement.textContent || ""; }
    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined) e.textContent = text;
        return e;
    }

    function card(v) {
        var a = el("a", "resume-card block bg-gray-700 rounded-lg overflow-hidden hover:bg-gray-600");
        a.href = "/wkt/watch/" + v.videoId + "?t=" + v.t;
        a.title = plain(v.title);
        var thumb = el("div", "relative aspect-video bg-black");
        var img = el("img", "w-full h-full object-cover");
        img.loading = "lazy"; img.alt = ""; img.src = "/wkt/back/vi/" + v.videoId + "/mqdefault.jpg";
        var time = el("span", "absolute bottom-2 right-1 bg-black/80 text-white text-xs px-1 rounded", clock(v.t) + " / " + clock(v.d));
        var track = el("div", "absolute left-0 right-0 bottom-0 h-1 bg-black/50");
        var bar = el("div", "h-1 bg-red-600");
        bar.style.width = v.pct + "%";
        track.append(bar);
        thumb.append(img, time, track);
        var body = el("div", "p-2");
        body.append(el("p", "text-sm font-semibold text-white line-clamp-2", plain(v.title) || v.videoId), el("p", "text-xs text-gray-400 truncate", plain(v.channel)));
        a.append(thumb, body);
        var del = el("button", "", "✕");
        del.type = "button";
        del.title = "続きから見るから消す";
        del.setAttribute("aria-label", del.title + ": " + (plain(v.title) || v.videoId));
        del.style.cssText = "position:absolute;top:4px;right:4px;width:36px;height:36px;border:0;border-radius:9999px;background:rgba(0,0,0,.75);color:#fff;cursor:pointer";
        del.addEventListener("click", function () { forget(v.videoId); });
        var wrap = el("div", "relative");
        wrap.append(a, del);
        return wrap;
    }

    // 消すのは再生位置だけ(閲覧履歴は残る)
    function forget(id) {
        var all = jsonOf("wktProgress", {});
        delete all[id];
        try { localStorage.setItem("wktProgress", JSON.stringify(all)); } catch (e) { return; }
        render();
    }

    function render() {
        var sec = document.getElementById("resumeSec"), grid = document.getElementById("resumeGrid");
        if (!sec || !grid) return;
        var list = pickResume(jsonOf("wakametubehistory", []), jsonOf("wktProgress", {}), 6);
        grid.textContent = "";
        if (!list.length) { sec.style.display = "none"; return; }
        list.forEach(function (v) { grid.append(card(v)); });
        sec.style.display = "";
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render); else render();
    window.addEventListener("pageshow", function (e) { if (e.persisted) render(); }); // 戻るボタンで戻ってきたときも、最新にする
})();
