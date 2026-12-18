// 再生方法の設定画面に、「通常」(サーバーから取得) のときの設定欄を足す。
//   ・最初に試すサーバーの優先順位 (↑↓ で並べ替え。再生できないときは、この順に切り替える)
//   ・最初に選ぶ画質
// 設定は Cookie に保存する (サーバーが動画ページを作るときに読むため)。保存は、画面の「保存」ボタンを押したとき。
//   wktServers … サーバー名を「.」でつないだ優先順位 (既定の順と同じなら Cookie は作らない)
//   wktQuality … auto / best / 1080 / 720 / 480 / 360 / 240 / 144 (auto なら Cookie は作らない)
// サーバー側の読み取りは server/playback-prefs.js。サーバー名と既定の順は、そこ・wkt-player.js と同じにしておく。
(function () {
    "use strict";

    var SERVERS = [
        { id: "invidious", name: "Invidious API + Zernio API" },
        { id: "acethinker", name: "AceThinker API" },
        { id: "freemake", name: "Freemake API" },
        { id: "siawaseok", name: "SiaTube API（ライブ対応）" },
        { id: "rapidapi", name: "Rapid API" },
        { id: "min-tube2-api", name: "MIN-Tube2 API" },
    ];
    var DEFAULT_ORDER = SERVERS.map(function (s) { return s.id; });
    var QUALITIES = [
        ["auto", "おまかせ（ふだんどおり）"],
        ["best", "いちばん高画質"],
        ["1080", "1080p"],
        ["720", "720p"],
        ["480", "480p"],
        ["360", "360p"],
        ["240", "240p"],
        ["144", "144p"],
    ];
    var SERVERS_COOKIE = "wktServers";
    var QUALITY_COOKIE = "wktQuality";
    var MAX_AGE = 31536000;

    function getCookie(name) {
        var m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
        return m ? decodeURIComponent(m[1]) : "";
    }
    function setCookie(name, value) {
        document.cookie = name + "=" + encodeURIComponent(value) + "; path=/; max-age=" + MAX_AGE;
    }
    function clearCookie(name) {
        document.cookie = name + "=; path=/; max-age=0";
    }

    // Cookie の値 → 全サーバーの並び (知らない名前・重複は無視。書いていないサーバーは既定の順で後ろに足す)
    function parseOrder(value) {
        var seen = {}, first = [];
        String(value || "").split(".").forEach(function (s) {
            if (DEFAULT_ORDER.indexOf(s) >= 0 && !seen[s]) { seen[s] = true; first.push(s); }
        });
        return first.concat(DEFAULT_ORDER.filter(function (s) { return !seen[s]; }));
    }
    function parseQuality(value) {
        return QUALITIES.some(function (q) { return q[0] === value; }) ? value : "auto";
    }

    function read() {
        return { order: parseOrder(getCookie(SERVERS_COOKIE)), quality: parseQuality(getCookie(QUALITY_COOKIE)) };
    }
    function write(state) {
        var order = parseOrder(state.order.join("."));
        if (order.join(".") === DEFAULT_ORDER.join(".")) clearCookie(SERVERS_COOKIE);
        else setCookie(SERVERS_COOKIE, order.join("."));
        var q = parseQuality(state.quality);
        if (q === "auto") clearCookie(QUALITY_COOKIE);
        else setCookie(QUALITY_COOKIE, q);
    }

    function nameOf(id) {
        for (var i = 0; i < SERVERS.length; i++) if (SERVERS[i].id === id) return SERVERS[i].name;
        return id;
    }

    var BTN_STYLE = "min-width:44px;min-height:36px;padding:2px 10px;border-radius:6px;border:1px solid rgba(128,128,128,.5);" +
        "background:#374151;color:#fff;cursor:pointer;font-size:14px;line-height:1.2;";

    function el(tag, attrs, text) {
        var e = document.createElement(tag);
        if (attrs) Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
        if (text != null) e.textContent = text;
        return e;
    }

    var state = read();
    var root = null, list = null, select = null;

    function render(focus) {
        list.textContent = "";
        state.order.forEach(function (id, i) {
            var li = el("li", { style: "display:flex;align-items:center;gap:8px;padding:6px 0;border-top:1px solid rgba(128,128,128,.25);" });
            li.appendChild(el("span", { style: "min-width:1.6em;text-align:right;opacity:.8;" }, String(i + 1)));
            var label = el("span", { style: "flex:1;min-width:0;word-break:break-word;" }, nameOf(id));
            if (i === 0) label.appendChild(el("span", { style: "margin-left:8px;font-size:12px;padding:1px 6px;border-radius:9999px;background:#2563eb;color:#fff;white-space:nowrap;" }, "最初に試す"));
            li.appendChild(label);
            var up = el("button", { type: "button", "data-move": "up", "data-id": id, style: BTN_STYLE, "aria-label": nameOf(id) + " を上へ" }, "↑");
            var down = el("button", { type: "button", "data-move": "down", "data-id": id, style: BTN_STYLE, "aria-label": nameOf(id) + " を下へ" }, "↓");
            if (i === 0) { up.disabled = true; up.style.opacity = ".35"; up.style.cursor = "default"; }
            if (i === state.order.length - 1) { down.disabled = true; down.style.opacity = ".35"; down.style.cursor = "default"; }
            li.appendChild(up);
            li.appendChild(down);
            list.appendChild(li);
        });
        if (focus) {
            var b = list.querySelector('button[data-id="' + focus.id + '"][data-move="' + focus.dir + '"]:not([disabled])') ||
                list.querySelector('button[data-id="' + focus.id + '"]:not([disabled])');
            if (b) b.focus();
        }
    }

    function move(id, dir) {
        var i = state.order.indexOf(id);
        var j = dir === "up" ? i - 1 : i + 1;
        if (i < 0 || j < 0 || j >= state.order.length) return;
        var t = state.order[i]; state.order[i] = state.order[j]; state.order[j] = t;
        render({ id: id, dir: dir });
    }

    function build(mount) {
        root = el("div", {
            id: "wktPrefs",
            style: "margin:16px 0;padding:12px 14px;border:1px solid rgba(128,128,128,.45);border-radius:8px;text-align:left;",
        });
        root.appendChild(el("h3", { style: "font-weight:700;font-size:1.05em;margin-bottom:4px;" }, "通常のときの設定（サーバーから取得）"));
        root.appendChild(el("p", { style: "font-size:13px;opacity:.8;margin-bottom:10px;" },
            "「通常」で再生するときに、最初に使うサーバーと画質を決められます。再生できないときは、サーバーを上から順に切り替えます。変更は「保存」を押すと反映されます。"));

        root.appendChild(el("div", { style: "font-weight:600;margin-bottom:2px;" }, "サーバーの優先順位（上ほど先に試します）"));
        list = el("ol", { style: "list-style:none;margin:0 0 12px;padding:0;" });
        root.appendChild(list);

        var lab = el("label", { style: "display:block;font-weight:600;margin-bottom:10px;" });
        lab.appendChild(document.createTextNode("最初に選ぶ画質"));
        select = el("select", { id: "wktQuality", style: "display:block;width:100%;margin-top:4px;padding:8px;border-radius:6px;border:1px solid rgba(128,128,128,.5);background:#1f2937;color:#fff;font-weight:400;" });
        QUALITIES.forEach(function (q) {
            var o = el("option", { value: q[0] }, q[1]);
            select.appendChild(o);
        });
        select.value = state.quality;
        select.addEventListener("change", function () { state.quality = parseQuality(select.value); });
        lab.appendChild(select);
        root.appendChild(lab);
        root.appendChild(el("p", { style: "font-size:12px;opacity:.75;margin:-4px 0 10px;" },
            "決めた画質が無い動画では、いちばん近い画質になります。「おまかせ」は、音声つきの画質があればそれを選びます。"));

        var reset = el("button", { type: "button", id: "wktPrefsReset", style: BTN_STYLE }, "初期設定に戻す");
        reset.addEventListener("click", function () {
            state = { order: DEFAULT_ORDER.slice(), quality: "auto" };
            select.value = "auto";
            render();
        });
        root.appendChild(reset);

        list.addEventListener("click", function (e) {
            var b = e.target && e.target.closest ? e.target.closest("button[data-move]") : null;
            if (b && !b.disabled) move(b.getAttribute("data-id"), b.getAttribute("data-move"));
        });

        mount.appendChild(root);
        render();
        refresh();
    }

    // 「通常」が選ばれているときだけ見せる (Edu・Nocookie は、サーバーを使わないため)
    function refresh() {
        if (!root) return;
        var r = document.querySelector('input[name="playbackMode"]:checked');
        root.hidden = !!r && r.value !== "normal";
        root.style.display = root.hidden ? "none" : "";
    }

    // 画面の「保存」ボタン (home: #saveButton / ほか: #saveSettings) を押したとき、ページ側の保存処理より先に書き込む
    // (ページ側は保存のあとすぐ別のページへ移るため、先に書いておく必要がある)
    function onSaveClick(e) {
        var t = e.target && e.target.closest ? e.target.closest("#saveButton, #saveSettings") : null;
        if (t && root) write(state);
    }

    function init() {
        var mount = document.getElementById("wktPrefsMount");
        if (!mount || root) return;
        state = read();
        build(mount);
        document.addEventListener("click", onSaveClick, true);
        document.addEventListener("change", function (e) {
            if (e.target && e.target.name === "playbackMode") refresh();
        });
        // ページ側が Cookie から選択を復元するのは、読み込みの途中や後 (ボタンで開いたとき) になることがあるので、
        // 読み込みが終わったとき・画面を押したときにも確かめ直す (軽い処理)
        window.addEventListener("load", refresh);
        document.addEventListener("click", function () { setTimeout(refresh, 0); });
    }

    window.WktPrefs = { read: read, write: write, parseOrder: parseOrder, DEFAULT_ORDER: DEFAULT_ORDER, init: init };

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
})();
