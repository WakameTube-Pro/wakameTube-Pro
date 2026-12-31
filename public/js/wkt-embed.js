// ===== わかめtube Pro: Edu / nocookie 再生ページの連続再生 =====
// この2つの再生は YouTube の埋め込みプレーヤー(iframe)なので、<video> には触れない。
// 代わりに YouTube の埋め込みAPI(postMessage)で「再生が終わった」を受け取り、サイドバーの関連動画の先頭へ移動する。
// (iframe の URL に enablejsapi=1 が付いている必要がある。サーバー側で付けている)
(function () {
    "use strict";
    let cfg = {};
    try { cfg = JSON.parse(document.getElementById("wktEmbedConfig").textContent); } catch (e) { return; }
    const videoId = cfg.videoId;
    const mode = cfg.mode === "nocookie" ? "nocookie" : "edu";
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId || "")) return;
    const frame = document.querySelector(".iframe-container iframe");
    if (!frame) return;

    const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } };
    const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* 保存できなくても動く */ } };
    const jsonOr = (s, d) => { try { const v = JSON.parse(s); return v === null || v === undefined ? d : v; } catch (e) { return d; } };
    const WATCH_RE = /^\/wkt\/watch\/([A-Za-z0-9_-]{11})(?:[?#]|$)/;

    // 「この連続再生で見た動画」は watch ページ(wkt-player.js)と共有する
    const PLAYED_KEY = "wktAutoPlayed";
    let played = [];
    try { played = jsonOr(sessionStorage.getItem(PLAYED_KEY), []); } catch (e) { played = []; }
    if (!Array.isArray(played)) played = [];
    if (!played.includes(videoId)) {
        played.push(videoId);
        try { sessionStorage.setItem(PLAYED_KEY, JSON.stringify(played.slice(-50))); } catch (e) { /* 同上 */ }
    }

    function nextTarget() {
        const seen = new Set(played);
        seen.add(videoId);
        const links = document.querySelectorAll('#sidebarRelated a[href^="/wkt/watch/"], #related-sidenone a[href^="/wkt/watch/"]');
        for (const a of links) {
            const m = WATCH_RE.exec(a.getAttribute("href") || "");
            if (!m || seen.has(m[1])) continue;
            const p = a.querySelector("p");
            const title = ((p ? p.textContent : a.textContent) || "").trim().replace(/\s+/g, " ").slice(0, 100);
            return { id: m[1], title: title || m[1] };
        }
        return null;
    }
    const go = (t) => { location.href = `/wkt/yt/${mode}/${t.id}`; };

    // ---- 画面: 連続再生のスイッチとカウントダウン ----
    const style = document.createElement("style");
    style.textContent = `
.wkt-px{margin-top:.5rem;padding:.5rem .75rem;background:#1f2937;border-radius:.5rem;display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;font-size:.85rem;color:#e5e7eb}
.wkt-px label{display:inline-flex;align-items:center;gap:.35rem;cursor:pointer;min-height:36px}
.wkt-px button{background:#374151;color:#fff;border:0;border-radius:.375rem;padding:.4rem .7rem;min-height:36px;cursor:pointer;font-size:.85rem}
.wkt-px button:hover{background:#4b5563}
.wkt-px-banner{margin-top:.5rem;padding:.6rem .75rem;background:#1e3a8a;border:1px solid #3b82f6;border-radius:.5rem;display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;color:#fff;font-size:.9rem}
.wkt-px-banner[hidden]{display:none}
.wkt-px-banner span{flex:1 1 12rem;min-width:0;overflow-wrap:anywhere}
.wkt-px-banner button{background:#2563eb;color:#fff;border:0;border-radius:.375rem;padding:.4rem .8rem;min-height:36px;cursor:pointer}
.wkt-px-banner button.sub{background:#374151}`;
    document.head.appendChild(style);

    let autoNext = lsGet("wktAutoNext", "true") === "true";
    const box = document.createElement("input");
    box.type = "checkbox"; box.id = "wktAutoNextToggle"; box.checked = autoNext;
    const label = document.createElement("label");
    label.htmlFor = box.id;
    label.title = "動画が終わったら、関連動画の先頭を自動で再生します";
    label.append(box, "連続再生");
    const nextBtn = document.createElement("button");
    nextBtn.type = "button"; nextBtn.textContent = "⏭ 次へ";
    const linkBtn = document.createElement("button");
    linkBtn.type = "button"; linkBtn.textContent = "🔗 位置をコピー";
    linkBtn.title = "いまの位置から再生できるリンクをコピーします";
    const bar = document.createElement("div");
    bar.className = "wkt-px";
    bar.append(label, nextBtn, linkBtn);
    const banner = document.createElement("div");
    banner.className = "wkt-px-banner"; banner.hidden = true; banner.setAttribute("role", "status");
    const text = document.createElement("span");
    const goBtn = document.createElement("button"); goBtn.type = "button"; goBtn.textContent = "今すぐ再生";
    const cancelBtn = document.createElement("button"); cancelBtn.type = "button"; cancelBtn.className = "sub"; cancelBtn.textContent = "キャンセル";
    banner.append(text, goBtn, cancelBtn);
    const host = frame.closest(".iframe-container") || frame;
    host.insertAdjacentElement("afterend", bar);
    bar.insertAdjacentElement("afterend", banner);

    let timer = null;
    function cancelCountdown() { if (timer) { clearInterval(timer); timer = null; } banner.hidden = true; }
    function startCountdown(t) {
        cancelCountdown();
        let left = 5;
        const render = () => { text.textContent = `次の動画: ${t.title}（${left}秒後に再生）`; };
        goBtn.onclick = () => { cancelCountdown(); go(t); };
        cancelBtn.onclick = cancelCountdown;
        banner.hidden = false;
        render();
        timer = setInterval(() => { left--; if (left <= 0) { cancelCountdown(); go(t); } else render(); }, 1000);
    }
    box.addEventListener("change", () => { autoNext = box.checked; lsSet("wktAutoNext", String(autoNext)); if (!autoNext) cancelCountdown(); });
    nextBtn.addEventListener("click", () => {
        const t = nextTarget();
        if (t) { go(t); return; }
        text.textContent = "次の動画が見つかりませんでした";
        banner.hidden = false;
    });

    // ---- YouTube 埋め込みAPI: 終了の検知 ----
    let origin = "";
    try { origin = new URL(frame.src).origin; } catch (e) { return; }
    let ended = false, gotMessage = false, pings = 0;
    let lastTime = 0; // 埋め込みプレーヤーが知らせてきた、いまの再生位置(秒)

    // ---- どこまで見たか (watch ページと同じ wktProgress に保存。ホーム・履歴・お気に入りがこれを読む) ----
    // 決まりは wkt-player.js の updateProgress と同じ: 30秒未満の動画・最初の5秒・残り10秒は残さない
    const readProgress = () => { const o = jsonOr(lsGet("wktProgress", "{}"), {}); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; };
    let live = false, duration = 0, state = -1, lastSave = 0, resumed = false, waitFor = 0, waitUntil = 0;
    function saveProgress(force) {
        const now = Date.now();
        if (live || (state !== 1 && state !== 2) || !(duration > 0) || (!force && now - lastSave < 5000)) return; // 再生が始まる前の 0 秒で、保存済みの位置を消さない
        if (now < waitUntil && lastTime < waitFor) return; // 続きへ移動し終わるまで待つ
        lastSave = now;
        const all = readProgress();
        if (duration >= 30 ? lastTime > duration - 10 : lastTime >= duration - 1) all[videoId] = { t: Math.floor(duration), d: Math.floor(duration), u: now };
        else if (duration < 30 || lastTime < 5) { if (!(all[videoId] && all[videoId].t >= all[videoId].d)) delete all[videoId]; }
        else all[videoId] = { t: Math.floor(lastTime), d: Math.floor(duration), u: now };
        const keys = Object.keys(all);
        if (keys.length > 300) keys.sort((a, b) => (all[a].u || 0) - (all[b].u || 0)).slice(0, keys.length - 300).forEach((k) => delete all[k]);
        lsSet("wktProgress", JSON.stringify(all));
    }
    // 再生が始まったら、前回の位置へ (URL で開始位置が指定されているときは、そちらが優先)
    function resume() {
        if (resumed) return;
        resumed = true;
        const p = readProgress()[videoId];
        if (/[?&]start=/.test(frame.src) || !p || !(p.t >= 5) || !(p.t <= p.d - 10)) return;
        waitFor = p.t - 3; waitUntil = Date.now() + 5000;
        frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "seekTo", args: [p.t, true] }), origin);
    }
    function onState(s) {
        const was = state;
        state = s;
        if (s === 1) resume();
        else if (s === 2 && was === 1) saveProgress(true);
        else if (s === 0 && duration > 0 && !live) { const all = readProgress(); all[videoId] = { t: Math.floor(duration), d: Math.floor(duration), u: Date.now() }; lsSet("wktProgress", JSON.stringify(all)); }
    }
    window.addEventListener("pagehide", () => saveProgress(true));

    function onEnded() {
        if (ended) return;
        ended = true;
        if (!autoNext) return;
        const t = nextTarget();
        if (t) startCountdown(t);
    }
    window.addEventListener("message", (e) => {
        if (e.source !== frame.contentWindow || e.origin !== origin) return; // 他のウィンドウからのメッセージは見ない
        gotMessage = true;
        const d = typeof e.data === "string" ? jsonOr(e.data, null) : e.data;
        if (!d || typeof d !== "object") return;
        if (d.event === "onStateChange") {
            if (typeof d.info === "number") onState(d.info);
            if (d.info === 0) onEnded();
            else if (d.info === 1 && !timer) ended = false; // くり返し再生の設定だと、終了の直後にまた再生が始まる。カウントダウン中はそのまま続ける
        } else if (d.event === "infoDelivery" && d.info && typeof d.info === "object") {
            const i = d.info;
            if (typeof i.currentTime === "number") lastTime = i.currentTime;
            if (i.videoData && i.videoData.isLive) live = true; // ライブは残さない
            if (typeof i.duration === "number") duration = i.duration;
            if (typeof i.playerState === "number") onState(i.playerState);
            if (typeof i.currentTime === "number") saveProgress(false);
            if (i.playerState === 0) onEnded();
            else if (i.playerState === 1) {
                // 終わりの手前で止まらずくり返す設定(loop)のとき、「終了」の通知が来ないことがあるので、位置でも見る
                if (i.duration > 30 && i.currentTime >= i.duration - 0.6) onEnded();
                else if (i.currentTime < i.duration - 3 && !timer) ended = false;
            }
        }
    });
    // ---- いまの位置のリンクをコピー / 概要欄の時刻から移動 ----
    const toast = (html) => { if (typeof showMessage === "function") showMessage(html); };
    const toastError = (html) => { if (typeof showerrorMessage === "function") showerrorMessage(html); };
    const clock = (sec) => { const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0"); };
    async function copyText(text) {
        try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* 次の方法へ */ }
        try {
            const ta = document.createElement("textarea");
            ta.value = text; ta.setAttribute("readonly", "");
            ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
            document.body.append(ta); ta.select();
            const ok = document.execCommand("copy");
            ta.remove();
            return ok;
        } catch (e) { return false; }
    }
    linkBtn.addEventListener("click", async () => {
        const sec = Math.floor(lastTime) || 0;
        const url = `${location.origin}/wkt/yt/${mode}/${videoId}` + (sec >= 1 ? `?t=${sec}` : "");
        if (await copyText(url)) toast(sec >= 1 ? `${clock(sec)} の位置のリンクをコピーしました` : "動画のリンクをコピーしました");
        else toastError("コピーできませんでした");
    });
    document.addEventListener("click", (e) => {
        const a = e.target.closest && e.target.closest("a[data-wkt-seek]");
        if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey) return; // 新しいタブで開く操作は、そのまま
        const sec = Math.floor(Number(a.getAttribute("data-wkt-seek")));
        if (!isFinite(sec) || sec < 0) return;
        e.preventDefault();
        lastTime = sec;
        if (gotMessage) {
            // 埋め込みAPIが使えるとき: 読み込み直さず、その位置へ移動して再生
            try {
                frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "seekTo", args: [sec, true] }), origin);
                frame.contentWindow.postMessage(JSON.stringify({ event: "command", func: "playVideo", args: [] }), origin);
            } catch (err) { /* 送れなければ、下の読み込み直しにはしない(位置だけ変わらない) */ }
        } else {
            // まだ使えないとき: その位置から始まるように、プレーヤーを読み込み直す
            try { const u = new URL(frame.src); u.searchParams.set("start", String(sec)); u.searchParams.set("autoplay", "1"); frame.src = u.href; } catch (err) { /* 何もしない */ }
        }
        (frame.closest(".iframe-container") || frame).scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    // 「このページの通知を受け取る」という合図を、読み込み後に数回送る (プレーヤーの準備が済むまで届かないため)
    function ping() {
        if (gotMessage || pings++ > 15) return;
        try { frame.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), origin); } catch (e) { /* まだ準備中 */ }
        setTimeout(ping, 1000);
    }
    frame.addEventListener("load", () => { pings = 0; gotMessage = false; resumed = false; state = -1; ping(); }); // 再読み込み(パラメーター切替など)のたびに、また合図を送る
    ping();
})();
