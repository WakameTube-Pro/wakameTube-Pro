// ===== ライト / ダーク / 自動 の切り替え =====
// どのページでも <head> の先頭で読み込む(server/theme.js が自動で入れる)。
// 描画の前に色を決めるため、defer や async は付けない(付けると、一瞬ダークが見えてしまう)。
//
// 設定は localStorage の wktTheme ("dark" | "light" | "auto")。決めていなければ "dark" (今までの見た目)。
//   <html data-wkt-theme="light|dark">      … いま使っている色(自動のときは、端末の設定で決まる)
//   <html data-wkt-theme-pref="dark|light|auto"> … 選んだ設定
//   <html class="dark">                      … Tailwind の dark: 用 (ダークのときだけ付く)
// ボタンは、属性 data-wkt-theme-slot のある要素に入る(ヘッダーは tube.js が置く)。
(function () {
    "use strict";
    var KEY = "wktTheme";
    var ORDER = ["dark", "light", "auto"]; // ボタンを押すたびに、この順で切り替わる
    var NAMES = { dark: "ダーク", light: "ライト", auto: "自動（端末の設定に合わせる）" };
    var root = document.documentElement;
    var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

    function get() {
        try { var v = localStorage.getItem(KEY); return ORDER.indexOf(v) >= 0 ? v : "dark"; } catch (e) { return "dark"; }
    }
    function effective(pref) { return pref === "auto" ? (mq && mq.matches ? "dark" : "light") : pref; }
    function next(pref) { return ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length]; }

    function apply() {
        var pref = get(), theme = effective(pref);
        root.setAttribute("data-wkt-theme", theme);
        root.setAttribute("data-wkt-theme-pref", pref);
        root.classList.toggle("dark", theme === "dark");
        return { pref: pref, theme: theme };
    }
    function announce() {
        var d = apply();
        try { document.dispatchEvent(new CustomEvent("wkt-themechange", { detail: d })); } catch (e) { /* 古いブラウザでは知らせなくてもよい */ }
    }
    function set(pref) {
        if (ORDER.indexOf(pref) < 0) return;
        try { localStorage.setItem(KEY, pref); } catch (e) { /* 保存できなくても、このページでは切り替わる */ }
        announce();
    }

    // ---- ボタン ----
    var ICON = {
        dark: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
        light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
        auto: '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
    };
    function svg(p) { return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + "</svg>"; }

    function button() {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "wkt-theme-btn";
        b.setAttribute("data-wkt-theme-btn", "");
        var status = document.createElement("span");
        status.className = "wkt-sr";
        status.setAttribute("role", "status");
        function paint() {
            var pref = get();
            b.innerHTML = svg(ICON[pref]);
            var label = "テーマ: " + NAMES[pref] + "（押すと" + NAMES[next(pref)].replace(/（.*/, "") + "に切り替え）";
            b.title = label;
            b.setAttribute("aria-label", label);
            return pref;
        }
        paint();
        b.addEventListener("click", function () {
            set(next(get()));
            status.textContent = "テーマ: " + NAMES[get()];
        });
        document.addEventListener("wkt-themechange", paint);
        var wrap = document.createDocumentFragment();
        wrap.append(b, status);
        return wrap;
    }
    function fill() {
        var slots = document.querySelectorAll("[data-wkt-theme-slot]");
        for (var i = 0; i < slots.length; i++) if (!slots[i].firstChild) slots[i].appendChild(button());
    }

    window.wktTheme = { get: get, set: set, next: next, effective: effective, button: button, fill: fill, ORDER: ORDER };
    apply();
    if (mq) {
        var onMq = function () { if (get() === "auto") announce(); };
        if (mq.addEventListener) mq.addEventListener("change", onMq); else if (mq.addListener) mq.addListener(onMq);
    }
    window.addEventListener("storage", function (e) { if (e.key === KEY) announce(); }); // 別のタブで切り替えたとき
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fill); else fill();
})();
