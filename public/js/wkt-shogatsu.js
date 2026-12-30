// ===== 正月の見た目 (1/1〜1/7。毎年出る) =====
// server/theme.js が、ほかの季節の飾りと同じ画面に入れる。テーマとは別の設定で、最初はオン。
// オフにしたことは、その年のぶんだけ覚える(localStorage の wktShogatsuOff = 年)。翌年は、またオンから始まる。
// 期間の前に確認するときは、アドレスに ?shogatsu=1 を付ける(そのタブを閉じるまで。?shogatsu=0 で戻す)。
// 降る雪は wkt-winter.js がそのまま出すので、ここでは降るものを足さない。
(function () {
    "use strict";
    var now = new Date(), month = now.getMonth(), root = document.documentElement; // 端末の日付で判断する (0 = 1月)
    var preview = false, asked = null;
    try {
        asked = new URLSearchParams(location.search).get("shogatsu");
        if (asked === "1") sessionStorage.setItem("wktShogatsuPreview", "1");
        if (asked === "0") sessionStorage.removeItem("wktShogatsuPreview");
        preview = sessionStorage.getItem("wktShogatsuPreview") === "1";
    } catch (e) { /* 保存できない端末では、プレビューは使えない */ }
    var inSeason = month === 0 && now.getDate() <= 7;
    // ページの中の枠(/wkt/back/…)には、重ねて出さない
    if ((!inSeason && !preview) || /^\/wkt\/back\//.test(location.pathname)) return;

    // 1月より前にプレビューするときは、次の年の干支を出す
    var yearNumber = now.getFullYear() + (month === 0 ? 0 : 1), year = String(yearNumber);
    var ETO = ["子（ねずみ）🐭", "丑（うし）🐮", "寅（とら）🐯", "卯（うさぎ）🐰", "辰（たつ）🐲", "巳（へび）🐍",
        "午（うま）🐴", "未（ひつじ）🐑", "申（さる）🐵", "酉（とり）🐔", "戌（いぬ）🐶", "亥（いのしし）🐗"];
    var KEY = "wktShogatsuOff", on = true;
    try {
        if (asked === "1") localStorage.removeItem(KEY); // 確認したいと指定されたときは、オフにしていても出す
        on = localStorage.getItem(KEY) !== year;
    } catch (e) { /* 読めなければ、オンのまま */ }
    root.classList.toggle("wkt-shogatsu", on);

    // 紅白の幕(赤と白の半円を交互に)と、上の金の線
    var scallop = function (color, x) { return "radial-gradient(circle at 50% 0," + color + " 9px,transparent 10px) " + x + "px 3px/40px 10px repeat-x"; };
    // 青海波(ヘッダーの地の模様)
    var wave = function (color) {
        return "radial-gradient(circle at 50% 100%,transparent 4px," + color + " 5px,transparent 6px,transparent 9px," + color + " 10px,transparent 11px)";
    };
    var style = document.createElement("style");
    style.textContent =
        ".wkt-noren,.wkt-shogatsu-card{display:none}" +
        "html.wkt-shogatsu .wkt-noren{display:block;position:fixed;pointer-events:none;z-index:2147483000;top:0;left:0;right:0;height:13px;" +
        "background:linear-gradient(#d4a017,#d4a017) top/100% 3px no-repeat," + scallop("#dc2626", 0) + "," + scallop("#fff", 20) + "}" +
        "html.wkt-shogatsu .wkt-hdr{background-color:#8f1414;background-image:" + wave("rgba(253,224,71,.16)") + ";background-size:24px 12px;border:0;border-bottom:3px solid #d4a017}" +
        "html.wkt-shogatsu[data-wkt-theme=\"light\"] .wkt-hdr{background-color:#fff1f2;background-image:" + wave("rgba(185,28,28,.13)") + "}" +
        // ホームのあいさつ
        "html.wkt-shogatsu .wkt-shogatsu-card{display:flex;flex-direction:column;align-items:center;gap:.15rem;width:min(92vw,700px);margin:0 auto 1rem;padding:.75rem 1rem;" +
        "border:2px solid #d4a017;border-radius:1rem;background:linear-gradient(135deg,#b91c1c,#7f1d1d);color:#fff;font-size:.9rem;line-height:1.5;text-align:center}" +
        ".wkt-shogatsu-card b{color:#fde68a;font-size:1.5rem;letter-spacing:.35em;margin-right:-.35em}" +
        // 切り替えボタン(オフのときは、色を消す)
        ".wkt-shogatsu-btn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:2.25rem;height:2.5rem;padding:0;border:0;border-radius:.5rem;background:none;font-size:1.25rem;cursor:pointer;filter:grayscale(1);opacity:.5}" +
        "html.wkt-shogatsu .wkt-shogatsu-btn{filter:none;opacity:1}" +
        ".wkt-shogatsu-btn:focus-visible{outline:2px solid #60a5fa;outline-offset:2px}" +
        // 狭い画面では、ホームのヘッダーにボタンが入りきらないので、カウンター画像を隠す(読み込みはされる)
        "@media (max-width:399px){.wkt-counter{display:none}}";
    document.head.appendChild(style);

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    }
    function button() {
        var b = el("button", "wkt-shogatsu-btn", "🎍");
        b.type = "button";
        b.setAttribute("aria-label", "お正月の見た目");
        function paint() {
            var v = root.classList.contains("wkt-shogatsu");
            b.setAttribute("aria-pressed", String(v));
            b.title = "お正月の見た目: " + (v ? "オン（押すとオフ）" : "オフ（押すとオン）");
        }
        b.addEventListener("click", function () {
            var v = root.classList.toggle("wkt-shogatsu");
            try { if (v) localStorage.removeItem(KEY); else localStorage.setItem(KEY, year); } catch (e) { /* 保存できなくても、このページでは切り替わる */ }
            paint();
        });
        paint();
        return b;
    }

    // wkt-winter.js より先に読み込む(雪が検索欄の位置を測る前に、あいさつを入れるため)
    function start() {
        var noren = el("div", "wkt-noren");
        noren.setAttribute("aria-hidden", "true");
        document.body.append(noren);
        var spot = document.querySelector(".hero-section .neb-card") || document.querySelector(".hero-section h1"); // ホームだけにある
        if (spot) {
            var card = el("div", "wkt-shogatsu-card");
            card.append(el("b", "", "謹賀新年"),
                el("span", "", "🎍 " + year + "年 あけましておめでとうございます"),
                el("span", "", "今年は " + ETO[(yearNumber - 4) % 12] + " の年"));
            spot.parentNode.insertBefore(card, spot);
        }
        var slots = document.querySelectorAll("[data-wkt-theme-slot]");
        for (var i = 0; i < slots.length; i++) slots[i].appendChild(button());
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
