// ===== クリスマスの見た目 (12/1〜12/25 だけ。毎年出る) =====
// server/theme.js が、ライト/ダークの切り替えと同じ画面に入れる。テーマとは別の設定で、最初はオン。
// オフにしたことは、その年のぶんだけ覚える(localStorage の wktXmasOff = 年)。翌年は、またオンから始まる。
(function () {
    "use strict";
    var now = new Date(); // 端末の日付で判断する
    // ページの中の枠(/wkt/back/…)には、重ねて出さない
    if (now.getMonth() !== 11 || now.getDate() > 25 || /^\/wkt\/back\//.test(location.pathname)) return;

    var KEY = "wktXmasOff", year = String(now.getFullYear()), root = document.documentElement, on = true;
    try { on = localStorage.getItem(KEY) !== year; } catch (e) { /* 読めなければ、オンのまま */ }
    root.classList.toggle("wkt-xmas", on);

    var TOP = "position:fixed;pointer-events:none;z-index:2147483000;"; // 飾りは、押す操作のじゃまをしない
    var bulb = function (x, color) { return "radial-gradient(circle at " + x + "px 4px," + color + " 0 4px,transparent 5px)"; };
    var style = document.createElement("style");
    style.textContent =
        ".wkt-snow,.wkt-lights{display:none}" +
        // 電飾
        "html.wkt-xmas .wkt-lights{display:block;" + TOP + "top:0;left:0;right:0;height:9px;background-image:" +
        [bulb(8, "#ef4444"), bulb(32, "#facc15"), bulb(56, "#22c55e"), bulb(80, "#60a5fa")].join(",") +
        ";background-size:96px 9px;animation:wkt-blink 1.6s steps(1) infinite}" +
        "@keyframes wkt-blink{50%{filter:brightness(.6)}}" +
        // 雪(動画の再生中は隠す)
        "html.wkt-xmas:not(.wkt-xmas-playing) .wkt-snow{display:block;" + TOP + "top:0;left:0;right:0;bottom:0;overflow:hidden}" +
        ".wkt-snow span{position:absolute;top:-2em;line-height:1;color:#fff;opacity:.7;animation:wkt-fall linear infinite}" +
        "html[data-wkt-theme=\"light\"] .wkt-snow span{color:#60a5fa}" +
        "@keyframes wkt-fall{to{transform:translate3d(2em,110vh,0) rotate(360deg)}}" +
        // ヘッダー: 赤と緑、下はキャンディケインの縞
        "html.wkt-xmas .wkt-hdr{background:linear-gradient(90deg,#7f1d1d,#14532d);border:0;border-bottom:3px solid;border-image:repeating-linear-gradient(45deg,#dc2626 0 8px,#fff 8px 16px) 3}" +
        "html.wkt-xmas[data-wkt-theme=\"light\"] .wkt-hdr{background:linear-gradient(90deg,#fecaca,#bbf7d0)}" +
        // 切り替えボタン(オフのときは、色を消す)
        ".wkt-xmas-btn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:2.25rem;height:2.5rem;padding:0;border:0;border-radius:.5rem;background:none;font-size:1.25rem;cursor:pointer;filter:grayscale(1);opacity:.5}" +
        "html.wkt-xmas .wkt-xmas-btn{filter:none;opacity:1}" +
        ".wkt-xmas-btn:focus-visible{outline:2px solid #60a5fa;outline-offset:2px}" +
        // とても狭い画面(360px 未満)は、ホームのヘッダーに 🎄 が入りきらないので、カウンター画像を隠す(読み込みはされる)
        "@media (max-width:359px){.wkt-counter{display:none}}" +
        // 動きを減らす設定の端末では、雪を出さず、電飾は点滅させない
        "@media (prefers-reduced-motion:reduce){html .wkt-snow{display:none!important}html .wkt-lights{animation:none!important}}";
    document.head.appendChild(style);

    function button() {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "wkt-xmas-btn";
        b.textContent = "🎄";
        b.setAttribute("aria-label", "クリスマスの見た目");
        function paint() {
            var v = root.classList.contains("wkt-xmas");
            b.setAttribute("aria-pressed", String(v));
            b.title = "クリスマスの見た目: " + (v ? "オン（押すとオフ）" : "オフ（押すとオン）");
        }
        b.addEventListener("click", function () {
            var v = root.classList.toggle("wkt-xmas");
            try { if (v) localStorage.removeItem(KEY); else localStorage.setItem(KEY, year); } catch (e) { /* 保存できなくても、このページでは切り替わる */ }
            paint();
        });
        paint();
        return b;
    }

    // wkt-theme.js がボタンを入れたあと(このほうが後に読み込まれる)に、同じ場所へ足す
    function start() {
        var lights = document.createElement("div");
        lights.className = "wkt-lights";
        var snow = document.createElement("div");
        snow.className = "wkt-snow";
        // Edu / nocookie (/wkt/yt/…) は、YouTube の枠で再生中かが分からないので、雪を出さない
        var count = /^\/wkt\/yt\//.test(location.pathname) ? 0 : 28;
        for (var i = 0; i < count; i++) {
            var f = document.createElement("span");
            f.textContent = "❄\uFE0E";
            f.style.cssText = "left:" + Math.random() * 100 + "%;font-size:" + (8 + Math.random() * 12) + "px;animation-duration:" + (9 + Math.random() * 10) + "s;animation-delay:-" + Math.random() * 19 + "s";
            snow.appendChild(f);
        }
        lights.setAttribute("aria-hidden", "true");
        snow.setAttribute("aria-hidden", "true");
        document.body.append(lights, snow);
        var slots = document.querySelectorAll("[data-wkt-theme-slot]");
        for (var j = 0; j < slots.length; j++) slots[j].appendChild(button());
    }
    function watchPlaying() {
        var playing = Array.prototype.some.call(document.querySelectorAll("video"), function (v) { return !v.paused && !v.ended; });
        root.classList.toggle("wkt-xmas-playing", playing);
    }
    ["playing", "pause", "ended", "emptied"].forEach(function (name) { document.addEventListener(name, watchPlaying, true); });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
