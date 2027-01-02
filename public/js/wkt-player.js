// ===== わかめtube Pro: 動画ページのプレイヤー強化 (views/tube/watch.ejs から読み込む) =====
// できること:
//   1. 前回の続きから再生 (再生位置を localStorage の wktProgress に保存)
//   2. 連続再生 (再生リストの次の動画 / 関連動画の先頭へ、5秒のカウントダウン付きで移動)
//   3. 再生できないとき、画質 → サーバー → Edu再生 の順に自動で切り替える
//   4. キーボードショートカット / 再生速度の記憶 / PiP / A-Bループ / 字幕 / 音量の記憶
//   5. 概要欄の時刻(1:23 など)をクリックして、その位置へ移動 / いまの位置のリンクをコピー
//   6. メディアキー・ロック画面からの操作と、曲名のように出るタイトル (Media Session)
//
// 純粋な関数は WktPlayerLogic に出してある (ブラウザの外からでもテストできる)。
// 画面の部品に触る処理は、そのあとの「ブラウザ側」から始まる。
(function () {
    "use strict";

    // ================= 純粋な関数 =================
    const SERVERS = ["invidious", "acethinker", "freemake", "siawaseok", "rapidapi", "min-tube2-api"];
    const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
    const PROGRESS_KEY = "wktProgress";
    const PROGRESS_MAX = 300;
    const WATCH_HREF_RE = /^\/wkt\/watch\/([A-Za-z0-9_-]{11})(?:[?#]|$)/;
    const LIST_ID_RE = /^[A-Za-z0-9_-]{2,80}$/;

    function fmtTime(sec) {
        sec = Math.max(0, Math.floor(Number(sec) || 0));
        const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
        const pad = (n) => String(n).padStart(2, "0");
        return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
    }

    // 保存済みの進捗 all に、いまの位置を反映した新しいオブジェクトを返す。
    //   30秒未満の動画 / 先頭5秒以内 / 終わりまで10秒以内 は「見終わり・未視聴」とみなして消す
    function updateProgress(all, id, t, d, now, max) {
        const out = Object.assign({}, all);
        // 最後まで見た動画は t === d で残す(一覧の線が端まで出る。続きからは再生しない)
        const done = d > 0 && (d >= 30 ? t > d - 10 : t >= d - 1);
        const finished = out[id] && out[id].t >= out[id].d;
        if (!isFinite(d) || !isFinite(t)) delete out[id];
        else if (done) out[id] = { t: Math.floor(d), d: Math.floor(d), u: now };
        else if (d < 30 || t < 5) { if (!finished) delete out[id]; } // 見直し始めた直後に、視聴済みを消さない
        else out[id] = { t: Math.floor(t), d: Math.floor(d), u: now };
        const keys = Object.keys(out);
        if (keys.length > max) {
            keys.sort((a, b) => (out[a].u || 0) - (out[b].u || 0)).slice(0, keys.length - max).forEach((k) => delete out[k]);
        }
        return out;
    }

    // 再生を始める位置(秒)。0 なら先頭から。?t= の指定があれば、保存より優先する
    function resumePoint(saved, duration, tParam) {
        if (!isFinite(duration) || duration <= 0) return 0;
        if (typeof tParam === "string" && /^\d+$/.test(tParam)) return Math.min(Number(tParam), Math.max(0, duration - 1));
        if (saved && isFinite(saved.t) && saved.t >= 5 && saved.t <= duration - 10) return saved.t;
        return 0;
    }

    // 画質の選択肢 options = [{ i, auto(統合), hls }] から、まだ失敗していない次の候補の番号を返す (無ければ -1)
    //   統合(映像+音声が1本) を優先 → なければ並び順どおり。HLS(ライブ)は他に無いときだけ
    function pickNextStream(options, failed) {
        const ok = options.filter((o) => !failed.has(o.i));
        const nonHls = ok.filter((o) => !o.hls);
        const pool = nonHls.length ? nonHls : ok;
        const auto = pool.find((o) => o.auto);
        return auto ? auto.i : pool.length ? pool[0].i : -1;
    }

    // 設定画面で決めたサーバーの優先順位 (Cookie wktServers。「.」区切り)。
    // 知らない名前・重複は無視し、書いていないサーバーは既定の順で後ろに足す。無ければ既定の順
    function serverOrderFrom(cookieValue) {
        const seen = new Set();
        const first = [];
        String(cookieValue || "").split(".").forEach((s) => {
            if (SERVERS.includes(s) && !seen.has(s)) { seen.add(s); first.push(s); }
        });
        return first.concat(SERVERS.filter((s) => !seen.has(s)));
    }

    // まだ試していない次のサーバー名 (無ければ null)。order を渡すと、その順に探す
    function nextServer(tried, current, order) {
        return (order || SERVERS).find((s) => s !== current && !tried.includes(s)) || null;
    }

    function parseWatchHref(href) {
        const m = WATCH_HREF_RE.exec(String(href || ""));
        return m ? m[1] : null;
    }

    // links = [{ id, title }] から、いまの動画と「この連続再生で見た動画」を除いた先頭を返す
    function pickRelated(links, currentId, played) {
        const seen = new Set(played || []);
        seen.add(currentId);
        return links.find((l) => l && l.id && !seen.has(l.id)) || null;
    }

    // 再生リストの並び ids の中で、currentId の前(dir=-1)/後(dir=+1)の動画
    function queueNeighbor(ids, currentId, dir) {
        if (!Array.isArray(ids)) return null;
        const i = ids.indexOf(currentId);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= ids.length) return null;
        return { id: ids[j], pos: j + 1, total: ids.length };
    }

    // 概要欄の時刻から移動する先(秒)。長さが分かっているときは、終わりの手前までにする。読めない値は null
function clampSeek(sec, duration) {
    const t = Number(sec);
    if (!isFinite(t) || t < 0) return null;
    return isFinite(duration) && duration > 0 ? Math.min(t, Math.max(0, duration - 0.5)) : t;
}

// いまの位置から再生できる共有リンク。1秒に満たないときは、位置を付けない
function shareUrl(origin, videoId, sec) {
    const t = Math.floor(Number(sec) || 0);
    return `${origin}/wkt/watch/${videoId}` + (t >= 1 ? `?t=${t}` : "");
}

const Logic = { SERVERS, RATES, fmtTime, clampSeek, shareUrl, updateProgress, resumePoint, pickNextStream, nextServer, serverOrderFrom, parseWatchHref, pickRelated, queueNeighbor };
    if (typeof module !== "undefined" && module.exports) module.exports = Logic;
    if (typeof window !== "undefined") window.WktPlayerLogic = Logic;
    if (typeof document === "undefined") return;

    // ================= ブラウザ側 =================
    const qs = new URLSearchParams(location.search);
    const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } };
    const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* 保存できなくても動く */ } };
    const ssGet = (k, d) => { try { const v = sessionStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } };
    const ssSet = (k, v) => { try { sessionStorage.setItem(k, v); } catch (e) { /* 同上 */ } };
    const ssDel = (k) => { try { sessionStorage.removeItem(k); } catch (e) { /* 同上 */ } };
    const jsonOr = (s, d) => { try { const v = JSON.parse(s); return v === null || v === undefined ? d : v; } catch (e) { return d; } };

    // ---- 自動切替の記録 (動画ページと、取得に失敗した画面の両方で使う) ----
    // 途中でページが切り替わっても続きが分かるよう、試したサーバーは sessionStorage に覚える (2分で失効)
    const FB_TTL = 2 * 60 * 1000;
    const fbKey = (id) => "wktFallback:" + id;
    function fbRead(id) {
        const s = jsonOr(ssGet(fbKey(id), "null"), null);
        return s && Date.now() - s.at < FB_TTL ? s : { at: Date.now(), servers: [], edu: false };
    }
    function fbWrite(id, s) { s.at = Date.now(); ssSet(fbKey(id), JSON.stringify(s)); }
    // 利用者が決めた優先順位 (Cookie wktServers)
    function serverOrder() {
        const m = document.cookie.match(/(?:^|; )wktServers=([^;]*)/);
        let v = "";
        try { v = m ? decodeURIComponent(m[1]) : ""; } catch (e) { v = ""; }
        return serverOrderFrom(v);
    }

    // ---- 取得に失敗した画面 (mattev.ejs): 次のサーバー → Edu再生 へ、自動で進む ----
    function autoRetry() {
        let c = null;
        try { c = JSON.parse(document.getElementById("wktErrorConfig").textContent); } catch (e) { return; }
        const box = document.getElementById("wktAutoRetry");
        if (!box || !c || !/^[A-Za-z0-9_-]{11}$/.test(c.videoId) || !SERVERS.includes(c.server)) return;
        const st = fbRead(c.videoId);
        const tried = new Set(st.servers).add(c.server);
        st.servers = Array.from(tried);
        const next = nextServer(st.servers, c.server, serverOrder());
        let url, label;
        if (next) { url = `/wkt/watch/${c.videoId}?server=${encodeURIComponent(next)}`; label = `サーバー「${next}」`; }
        else if (!st.edu) { st.edu = true; url = `/wkt/yt/edu/${c.videoId}`; label = "Edu再生"; }
        else { box.textContent = "すべての方法を試しました。時間をおいて、もう一度お試しください。"; box.hidden = false; return; }
        const text = document.createElement("span");
        const stop = document.createElement("button");
        stop.type = "button";
        stop.textContent = "止める";
        stop.className = "ml-3 px-3 py-1 bg-gray-600 rounded";
        box.append(text, stop);
        box.hidden = false;
        let left = 3;
        let timer = null;
        const show = () => { text.textContent = `${left}秒後に、自動で${label}を試します`; };
        const cancel = () => { clearInterval(timer); box.hidden = true; };
        show();
        timer = setInterval(() => {
            if (--left > 0) return show();
            clearInterval(timer);
            fbWrite(c.videoId, st);
            location.href = url;
        }, 1000);
        stop.addEventListener("click", cancel);
        // 自分でサーバーを選び始めたら、勝手には進まない
        const sel = document.getElementById("serverSelect");
        if (sel) { sel.addEventListener("focus", cancel); sel.addEventListener("change", cancel); }
        const settings = document.getElementById("openPlaybackSettings");
        if (settings) settings.addEventListener("click", cancel);
    }
    if (document.getElementById("wktErrorConfig")) { autoRetry(); return; }

    const video = document.getElementById("video");
    const audio = document.getElementById("audio");
    let cfg = {};
    try { cfg = JSON.parse(document.getElementById("wktWatchConfig").textContent); } catch (e) { /* 設定が無ければ何もしない */ }
    const videoId = cfg.videoId;
    if (!video || !videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;

    const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    // ページ側の通知 (showMessage は HTML を受け取る。動的な文字は必ず esc() を通すこと)
    // クリップボードへコピー。使えない環境(http など)では、古い方法に切り替える。できたら true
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
    const toast = (html) => { if (typeof showMessage === "function") showMessage(html); };
    const toastError = (html) => { if (typeof showerrorMessage === "function") showerrorMessage(html); };

    // ---- 画面の部品を作る小さな道具 ----
    function h(tag, props, ...kids) {
        const e = document.createElement(tag);
        for (const k in props || {}) {
            if (k === "class") e.className = props[k];
            else if (k.startsWith("on")) e.addEventListener(k.slice(2), props[k]);
            else e.setAttribute(k, props[k]);
        }
        kids.flat().forEach((c) => e.append(c));
        return e;
    }

    const style = document.createElement("style");
    style.textContent = `
.wkt-px{margin-top:.5rem;padding:.5rem .75rem;background:#1f2937;border-radius:.5rem;display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;font-size:.85rem;color:#e5e7eb}
.wkt-px button,.wkt-px select{background:#374151;color:#fff;border:0;border-radius:.375rem;padding:.4rem .7rem;min-height:36px;cursor:pointer;font-size:.85rem}
.wkt-px button:hover,.wkt-px select:hover{background:#4b5563}
.wkt-px button[aria-pressed=true]{background:#2563eb}
.wkt-px button:focus-visible,.wkt-px select:focus-visible{outline:2px solid #60a5fa;outline-offset:1px}
.wkt-px label{display:inline-flex;align-items:center;gap:.35rem;cursor:pointer;min-height:36px}
.wkt-px [hidden],.wkt-px-banner[hidden],.wkt-px-menu[hidden]{display:none}
.wkt-px-pos,.wkt-px-sleep{color:#9ca3af}
.wkt-px-banner{margin-top:.5rem;padding:.6rem .75rem;background:#1e3a8a;border:1px solid #3b82f6;border-radius:.5rem;display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;color:#fff;font-size:.9rem}
.wkt-px-banner span{flex:1 1 12rem;min-width:0;overflow-wrap:anywhere}
.wkt-px-banner button{background:#2563eb;color:#fff;border:0;border-radius:.375rem;padding:.4rem .8rem;min-height:36px;cursor:pointer}
.wkt-px-banner button.sub{background:#374151}
.wkt-px-menu{margin-top:.5rem;padding:.4rem;background:#111827;border:1px solid #374151;border-radius:.5rem;display:flex;flex-direction:column;gap:.25rem}
.wkt-px-menu button{text-align:left;background:transparent;color:#e5e7eb;border:0;border-radius:.375rem;padding:.45rem .6rem;cursor:pointer;min-height:36px}
.wkt-px-menu button:hover{background:#374151}
.wkt-px-menu button[aria-current=true]{background:#2563eb;color:#fff}`;
    document.head.appendChild(style);

    // ---- 音量・再生速度の記憶 ----
    // 映像と音声が別ストリームのとき、音は <audio> から出ているので、音量とミュートを <audio> にも反映する
    function syncAudioVolume() {
        if (!audio) return;
        audio.volume = video.volume;
        audio.muted = video.muted;
    }
    const savedVol = jsonOr(lsGet("wktVolume", "null"), null);
    if (savedVol && typeof savedVol.v === "number" && savedVol.v >= 0 && savedVol.v <= 1) {
        video.volume = savedVol.v;
        video.muted = !!savedVol.m;
    }
    syncAudioVolume();
    // 自動再生がブラウザに止められたときは、ミュートで再生する (これは保存しない。次の動画では元の音量に戻る)
    let forcedMute = false;
    video.addEventListener("volumechange", () => {
        syncAudioVolume();
        if (forcedMute) { if (video.muted) return; forcedMute = false; } // ミュートのまま = 自動の設定。自分で解除したら普通に保存する
        lsSet("wktVolume", JSON.stringify({ v: video.volume, m: video.muted }));
    });

    const savedRate = parseFloat(lsGet("wktRate", "1"));
    if (RATES.includes(savedRate)) {
        video.defaultPlaybackRate = savedRate; // load() し直しても、この速度に戻る
        video.playbackRate = savedRate;
    }

    // ---- 前回の続きから再生 ----
    let resumeDone = false;   // 再生位置の決定が終わるまでは、保存しない (先頭の 0 秒で保存済みの位置を消さないため)
    let saveEnabled = false;
    let lastSave = 0;

    function saveProgress(force) {
        if (!saveEnabled) return;
        const now = Date.now();
        if (!force && now - lastSave < 5000) return;
        lastSave = now;
        const d = video.duration;
        if (!isFinite(d)) return; // ライブ配信など
        const all = jsonOr(lsGet(PROGRESS_KEY, "{}"), {});
        lsSet(PROGRESS_KEY, JSON.stringify(updateProgress(all, videoId, video.currentTime, d, now, PROGRESS_MAX)));
    }

    function onMetadata() {
        if (resumeDone) return;
        resumeDone = true;
        const saved = jsonOr(lsGet(PROGRESS_KEY, "{}"), {})[videoId] || null;
        const t = resumePoint(saved, video.duration, qs.get("t"));
        if (t > 0) {
            video.currentTime = t;
            const shared = /^\d+$/.test(qs.get("t") || ""); // 共有リンク(?t=)で開いたとき
                    toast(`${shared ? "指定された位置" : "前回の続き"}（${fmtTime(t)}）から再生します。<a href="#" data-wkt-restart style="color:#60a5fa;text-decoration:underline">最初から</a>`);
        }
        saveEnabled = true;
    }
    if (video.readyState >= 1) onMetadata();
    else video.addEventListener("loadedmetadata", onMetadata);

    document.addEventListener("click", (e) => {
        const a = e.target.closest && e.target.closest("[data-wkt-restart]");
        if (!a) return;
        e.preventDefault();
        video.currentTime = 0;
        saveProgress(true);
    });
    video.addEventListener("timeupdate", () => saveProgress(false));
    video.addEventListener("pause", () => saveProgress(true));
    video.addEventListener("ended", () => saveProgress(true)); // 終わりまで見たら、続きの記録は消える
    document.addEventListener("visibilitychange", () => { if (document.hidden) saveProgress(true); });
    window.addEventListener("pagehide", () => saveProgress(true));

    // 連続再生で来たときは、読み込めたら自動で再生する。
    // 音ありの自動再生はブラウザに止められることがあるので、その場合はミュートで再生して知らせる (M キーか音量で解除)
    if (qs.get("autoplay") === "1") {
        const go = () => {
            video.play().catch(() => {
                const wasMuted = video.muted;
                forcedMute = true;
                video.muted = true;
                video.play().then(
                    () => toast("ブラウザの設定で音ありの自動再生が止められたため、ミュートで再生しています。<b>M</b> キーか音量ボタンで解除できます"),
                    () => { forcedMute = false; video.muted = wasMuted; toast("ブラウザの設定で自動再生が止められました。▶ を押して再生してください"); }
                );
            });
        };
        if (video.readyState >= 2) go();
        else video.addEventListener("canplay", go, { once: true });
    }

    // ---- 連続再生 (再生リスト / 関連動画) ----
    const AUTONEXT_KEY = "wktAutoNext";
    let autoNext = lsGet(AUTONEXT_KEY, "true") === "true";

    const PLAYED_KEY = "wktAutoPlayed";
    const played = jsonOr(ssGet(PLAYED_KEY, "[]"), []);
    if (!played.includes(videoId)) {
        played.push(videoId);
        ssSet(PLAYED_KEY, JSON.stringify(played.slice(-50)));
    }

    function getQueue() {
        const list = qs.get("list");
        if (!list || !LIST_ID_RE.test(list)) return null;
        const q = jsonOr(lsGet("wktQueue", "null"), null);
        return q && q.id === list && Array.isArray(q.ids) ? q : null;
    }

    function relatedLinks() {
        const out = [];
        document.querySelectorAll('#sidebarRelated a[href^="/wkt/watch/"], #related-sidenone a[href^="/wkt/watch/"]').forEach((a) => {
            const id = parseWatchHref(a.getAttribute("href"));
            if (!id) return;
            const p = a.querySelector("p");
            const title = ((p ? p.textContent : a.textContent) || "").trim().replace(/\s+/g, " ").slice(0, 100);
            out.push({ id, title });
        });
        return out;
    }

    // 次に再生する動画 { id, title, list? }。無ければ null
    function nextTarget() {
        const q = getQueue();
        if (q) {
            const n = queueNeighbor(q.ids, videoId, 1);
            if (n) return { id: n.id, title: `再生リスト ${n.pos}/${n.total} 本目`, list: q.id };
            return null; // 再生リストの最後
        }
        const r = pickRelated(relatedLinks(), videoId, played);
        return r ? { id: r.id, title: r.title || r.id } : null;
    }
    function prevTarget() {
        const q = getQueue();
        const n = q ? queueNeighbor(q.ids, videoId, -1) : null;
        return n ? { id: n.id, title: `再生リスト ${n.pos}/${n.total} 本目`, list: q.id } : null;
    }

    function watchUrl(target, autoplay) {
        const p = [];
        if (autoplay) p.push("autoplay=1");
        if (target.list) p.push("list=" + encodeURIComponent(target.list));
        const server = qs.get("server");
        if (SERVERS.includes(server)) p.push("server=" + encodeURIComponent(server));
        return `/wkt/watch/${target.id}` + (p.length ? "?" + p.join("&") : "");
    }
    function goTo(target) {
        saveProgress(true);
        location.href = watchUrl(target, true);
    }

    // ---- 画面: ツールバー + カウントダウン + 字幕メニュー ----
    const bar = h("div", { class: "wkt-px", role: "toolbar", "aria-label": "プレイヤーの追加機能" });
    const banner = h("div", { class: "wkt-px-banner", role: "status", hidden: "" });
    const bannerText = h("span");
    const bannerGo = h("button", { type: "button" }, "今すぐ再生");
    const bannerCancel = h("button", { type: "button", class: "sub" }, "キャンセル");
    banner.append(bannerText, bannerGo, bannerCancel);
    const capMenu = h("div", { class: "wkt-px-menu", hidden: "", role: "menu", "aria-label": "字幕" });

    // 連続再生のトグル
    const autoBox = h("input", { type: "checkbox", id: "wktAutoNextToggle" });
    autoBox.checked = autoNext;
    autoBox.addEventListener("change", () => {
        autoNext = autoBox.checked;
        lsSet(AUTONEXT_KEY, String(autoNext));
        if (!autoNext) cancelCountdown();
    });
    bar.append(h("label", { for: "wktAutoNextToggle", title: "動画が終わったら、次の動画を自動で再生します" }, autoBox, "連続再生"));

    // 前へ / 次へ
    const prevBtn = h("button", { type: "button", title: "再生リストの前の動画 (Shift+P)" }, "⏮ 前へ");
    const nextBtn = h("button", { type: "button", title: "次の動画 (Shift+N)" }, "⏭ 次へ");
    prevBtn.addEventListener("click", () => { const t = prevTarget(); if (t) goTo(t); });
    nextBtn.addEventListener("click", () => { const t = nextTarget(); if (t) goTo(t); else toast("次の動画が見つかりませんでした"); });
    const posLabel = h("span", { class: "wkt-px-pos" });
    const q0 = getQueue();
    const here = q0 ? q0.ids.indexOf(videoId) : -1;
    if (here >= 0) posLabel.textContent = `📃 再生リスト ${here + 1}/${q0.ids.length}`;
    prevBtn.hidden = !prevTarget();
    bar.append(posLabel, prevBtn, nextBtn);

    // 再生速度
    const rateSel = h("select", { "aria-label": "再生速度", title: "再生速度 ( < / > キー)" });
    RATES.forEach((r) => rateSel.append(h("option", { value: String(r) }, r === 1 ? "速度 1x (標準)" : `速度 ${r}x`)));
    const syncRateSel = () => {
        const cur = RATES.includes(video.playbackRate) ? video.playbackRate : 1;
        rateSel.value = String(cur);
    };
    rateSel.addEventListener("change", () => { video.playbackRate = Number(rateSel.value); });
    video.addEventListener("ratechange", () => { syncRateSel(); lsSet("wktRate", String(video.playbackRate)); });
    syncRateSel();
    bar.append(rateSel);

    // PiP
    const pipBtn = h("button", { type: "button", title: "ピクチャーインピクチャー (I キー)" }, "🗗 PiP");
    function togglePip() {
        if (!document.pictureInPictureEnabled || video.disablePictureInPicture) { toast("このブラウザではPiPを使えません"); return; }
        const p = document.pictureInPictureElement ? document.exitPictureInPicture() : video.requestPictureInPicture();
        p.catch(() => toast("PiPを開始できませんでした。動画の読み込み後にもう一度お試しください"));
    }
    pipBtn.addEventListener("click", togglePip);
    if (!document.pictureInPictureEnabled) pipBtn.hidden = true;
    bar.append(pipBtn);

    // A-B ループ
    const ab = { a: null, b: null };
    const abBtn = h("button", { type: "button", "aria-pressed": "false", title: "A点とB点の間をくり返します (A キー: A点 → B点 → 解除)" }, "A-B ループ");
    function abLabel() {
        abBtn.setAttribute("aria-pressed", String(ab.a !== null && ab.b !== null));
        abBtn.textContent = ab.a === null ? "A-B ループ" : ab.b === null ? `A ${fmtTime(ab.a)} → B?` : `A ${fmtTime(ab.a)} – B ${fmtTime(ab.b)}`;
    }
    function abStep() {
        if (ab.a === null) { ab.a = video.currentTime; toast(`A点を ${fmtTime(ab.a)} に設定しました。もう一度で B点です`); }
        else if (ab.b === null) {
            ab.b = video.currentTime;
            if (ab.b <= ab.a) [ab.a, ab.b] = [ab.b, ab.a];
            if (ab.b - ab.a < 1) { ab.a = ab.b = null; toast("A点とB点が近すぎます。やり直してください"); }
            else toast(`${fmtTime(ab.a)} – ${fmtTime(ab.b)} をくり返します`);
        } else { ab.a = ab.b = null; toast("A-B ループを解除しました"); }
        abLabel();
    }
    abBtn.addEventListener("click", abStep);
    video.addEventListener("timeupdate", () => {
        if (ab.a !== null && ab.b !== null && video.currentTime >= ab.b) video.currentTime = ab.a;
    });
    bar.append(abBtn);

    // 字幕
    // 字幕が使えない動画・環境では、ボタンを出さない (再生が始まってから、一覧を1回だけ問い合わせて、取れたときだけ表示する)。
    // 取得元は YouTube が制限することがあり、サーバー側は YouTube → Invidious の順に試している
    const capBtn = h("button", { type: "button", "aria-expanded": "false", title: "字幕 (C キー)", hidden: "" }, "💬 字幕");
    let capTracks = null;   // null = まだ問い合わせていない / [] = 使えない
    let capProbe = null;
    let capUrl = null;
    let capCurrent = "";
    // 字幕が使えないとき、代わりに案内する方法: Edu再生なら YouTube 標準の字幕ボタン(CC)がそのまま使える
    const CAP_ALT = `<a href="/wkt/yt/edu/${videoId}" style="color:#60a5fa;text-decoration:underline">Edu再生で開く</a>と、YouTube標準の字幕ボタン(CC)が使えます`;
    function clearCaption() {
        video.querySelectorAll("track[data-wkt]").forEach((t) => t.remove());
        if (capUrl) { URL.revokeObjectURL(capUrl); capUrl = null; }
        capCurrent = "";
    }
    function probeCaptions() {
        if (!capProbe) {
            capProbe = fetch(`/wkt/back/captions/${videoId}`, { credentials: "same-origin" })
                .then((r) => { if (!r.ok) throw new Error("list " + r.status); return r.json(); })
                .then((list) => { capTracks = Array.isArray(list) ? list : []; })
                .catch(() => { capTracks = []; })
                .then(() => { capBtn.hidden = capTracks.length === 0; });
        }
        return capProbe;
    }
    // 再生が始まって少しあとに問い合わせる (読み込みの邪魔をしない)
    video.addEventListener("playing", () => setTimeout(probeCaptions, 1500), { once: true });
    async function showCaption(track, tlang) {
        const url = `/wkt/back/captions/${videoId}/${track.index}` + (tlang ? `?tlang=${encodeURIComponent(tlang)}` : "");
        const r = await fetch(url, { credentials: "same-origin" });
        if (!r.ok) throw new Error("caption " + r.status);
        const text = await r.text();
        clearCaption();
        capUrl = URL.createObjectURL(new Blob([text], { type: "text/vtt" }));
        const label = tlang ? `${track.name} → ${tlang}` : track.name;
        const el = h("track", { kind: "captions", label, srclang: tlang || track.lang || "und", src: capUrl, "data-wkt": "1" });
        video.append(el);
        el.track.mode = "showing";
        capCurrent = (tlang || "") + "|" + track.index;
    }
    function buildCapMenu() {
        capMenu.replaceChildren();
        const item = (label, key, fn) => {
            const b = h("button", { type: "button", role: "menuitem" }, label);
            if (key === capCurrent) b.setAttribute("aria-current", "true");
            b.addEventListener("click", async () => {
                capMenu.hidden = true;
                capBtn.setAttribute("aria-expanded", "false");
                try { await fn(); } catch (e) {
                    // 一覧は取れたのに本文が取れない = この環境では使えない。ボタンを下げて、代わりの方法を案内する
                    capTracks = [];
                    capBtn.hidden = true;
                    toastError("字幕を取得できませんでした。" + CAP_ALT);
                }
            });
            capMenu.append(b);
        };
        item("字幕なし", "", async () => { clearCaption(); });
        capTracks.forEach((t) => item(`${t.name || t.lang}${t.auto ? "（自動生成）" : ""}`, "|" + t.index, () => showCaption(t, "")));
        const tr = capTracks.find((t) => t.translatable);
        if (tr && !capTracks.some((t) => /^ja/i.test(t.lang))) item(`日本語に自動翻訳（元: ${tr.name || tr.lang}）`, "ja|" + tr.index, () => showCaption(tr, "ja"));
    }
    async function toggleCaptionMenu() {
        if (!capMenu.hidden) { capMenu.hidden = true; capBtn.setAttribute("aria-expanded", "false"); return; }
        await probeCaptions();
        if (!capTracks || capTracks.length === 0) { toast("この動画の字幕は使えません（字幕がない、または取得が制限されています）。" + CAP_ALT); return; }
        buildCapMenu();
        capMenu.hidden = false;
        capBtn.setAttribute("aria-expanded", "true");
    }
    capBtn.addEventListener("click", toggleCaptionMenu);
    bar.append(capBtn);

    // いまの位置のリンクをコピー
    const linkBtn = h("button", { type: "button", title: "いまの位置から再生できるリンクをコピーします" }, "🔗 位置をコピー");
    linkBtn.addEventListener("click", async () => {
        const sec = Math.floor(video.currentTime || 0);
        const done = await copyText(shareUrl(location.origin, videoId, sec));
        if (done) toast(sec >= 1 ? `${fmtTime(sec)} の位置のリンクをコピーしました` : "動画のリンクをコピーしました");
        else toastError("コピーできませんでした");
    });
    bar.append(h("button", { type: "button", title: "今映っている場面を画像で保存します"}, "📷 場面を保存"));
    bar.lastChild.addEventListener("click", () => {
        if (!video.videoWidth) { toastError("動画を読み込んでから押してください"); return; }
        try {
            const c = document.createElement("canvas");
            c.width = video.videoWidth; c.height = video.videoHeight;
            c.getContext("2d").drawImage(video, 0, 0);
            const a = document.createElement("a");
            a.download = `${videoId}_${Math.floor(video.currentTime)}s.png`;
            a.href = c.toDataURL("image/png");
            a.click();
            toast("この場面を保存しました");
        } catch (e) { toastError("この再生方法では、画像を保存できません"); }
    });
    bar.append(linkBtn);

    // スリープタイマー。時刻で指定したものは、連続再生で次の動画へ移っても続くように sessionStorage に持つ
    const SLEEP_KEY = "wktSleep";
    let sleepAt = Number(ssGet(SLEEP_KEY, "0")) || 0;
    let sleepEnd = false; // 「この動画の終わりで止める」
    if (sleepAt && sleepAt <= Date.now()) { sleepAt = 0; ssDel(SLEEP_KEY); } // 古い指定で、あとから開いた動画を止めない
    const sleepSel = h("select", { "aria-label": "スリープタイマー", title: "指定した時間で、再生を一時停止します" });
    [["", "⏲ タイマーなし"], ["15", "15分後に停止"], ["30", "30分後に停止"], ["60", "60分後に停止"], ["end", "この動画の終わりで停止"]]
        .forEach(([v, t]) => sleepSel.append(h("option", { value: v }, t)));
    const sleepLeft = h("span", { class: "wkt-px-sleep" });
    function setSleep(value) {
        if (sleepEnd) video.loop = lsGet("videoLoop", "false") === "true"; // ループの設定を元に戻す
        sleepEnd = value === "end";
        sleepAt = Number(value) > 0 ? Date.now() + Number(value) * 60000 : 0;
        if (sleepAt) ssSet(SLEEP_KEY, String(sleepAt)); else ssDel(SLEEP_KEY);
        if (sleepEnd) { video.loop = false; cancelCountdown(); } // ループ中は終わりが来ないので、一時的に切る
        sleepSel.value = value;
        tickSleep();
    }
    function tickSleep() {
        if (sleepAt && Date.now() >= sleepAt) {
            setSleep("");
            cancelCountdown();
            video.pause();
            toast("スリープタイマーで一時停止しました");
            return;
        }
        sleepLeft.textContent = sleepAt ? `あと${Math.ceil((sleepAt - Date.now()) / 60000)}分` : "";
    }
    sleepSel.addEventListener("change", () => setSleep(sleepSel.value));
    setInterval(tickSleep, 1000);
    bar.append(sleepSel, sleepLeft);

    // ショートカット一覧
    const helpBtn = h("button", { type: "button", title: "キーボードショートカットの一覧 (? キー)" }, "⌨");
    const HELP = [
        "【キーボードショートカット】",
        "Space: 再生/一時停止    K: 再生/一時停止",
        "← / J: 10秒戻る    → / L: 10秒進む",
        "0〜9: 動画の0%〜90%の位置へ",
        "M: ミュート    F: 全画面    I: PiP",
        "< / > : 再生速度を下げる / 上げる",
        "A: A-Bループ (A点 → B点 → 解除)",
        "C: 字幕メニュー",
        ", / . : 1コマ戻る / 進む    / : 検索欄へ",
        "Shift+N: 次の動画    Shift+P: 前の動画",
    ].join("\n");
    helpBtn.addEventListener("click", () => alert(HELP));
    bar.append(helpBtn);

    if (sleepAt) { const m = (sleepAt - Date.now()) / 60000; sleepSel.value = m > 30 ? "60" : m > 15 ? "30" : "15"; tickSleep(); }

    const anchor = document.querySelector(".video-frame");
    if (anchor) anchor.insertAdjacentElement("afterend", bar);
    else (video.parentElement || document.body).append(bar);
    bar.insertAdjacentElement("afterend", banner);
    banner.insertAdjacentElement("afterend", capMenu);
    abLabel();

    // ---- 概要欄の時刻をクリックして、その位置へ移動 ----
    function seekTo(sec) {
        const t = clampSeek(sec, video.duration);
        if (t === null) return;
        video.currentTime = t;
        video.play().catch(() => { /* 自動再生が許されないときは、位置だけ変わる */ });
        const frame = video.closest(".video-frame") || video;
        frame.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    document.addEventListener("click", (e) => {
        const a = e.target.closest && e.target.closest("a[data-wkt-seek]");
        if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey) return; // 新しいタブで開く操作は、そのまま
        e.preventDefault();
        seekTo(a.getAttribute("data-wkt-seek"));
    });

    // ---- メディアキー・ロック画面・イヤホンのボタン (Media Session) ----
    if ("mediaSession" in navigator && typeof MediaMetadata === "function") {
        const ms = navigator.mediaSession;
        ms.metadata = new MediaMetadata({
            title: cfg.title || document.title,
            artist: cfg.channel || "",
            artwork: [{ src: `${location.origin}/wkt/back/vi/${videoId}/hqdefault.jpg`, sizes: "480x360", type: "image/jpeg" }],
        });
        const on = (name, fn) => { try { ms.setActionHandler(name, fn); } catch (e) { /* この端末が対応していない操作は、無視する */ } };
        on("play", () => { video.play().catch(() => {}); });
        on("pause", () => video.pause());
        on("seekbackward", (d) => { video.currentTime = Math.max(0, video.currentTime - ((d && d.seekOffset) || 10)); });
        on("seekforward", (d) => { const t = clampSeek(video.currentTime + ((d && d.seekOffset) || 10), video.duration); if (t !== null) video.currentTime = t; });
        on("seekto", (d) => { const t = clampSeek(d && d.seekTime, video.duration); if (t !== null) video.currentTime = t; });
        on("nexttrack", () => { const t = nextTarget(); if (t) goTo(t); });
        on("previoustrack", () => { const t = prevTarget(); if (t) goTo(t); });
        let lastPos = 0;
        video.addEventListener("timeupdate", () => {
            const now = Date.now();
            if (now - lastPos < 1000 || !isFinite(video.duration) || video.duration <= 0) return; // 1秒に1回だけ
            lastPos = now;
            try { ms.setPositionState({ duration: video.duration, playbackRate: video.playbackRate || 1, position: Math.min(video.currentTime, video.duration) }); } catch (e) { /* 値が合わないときは、更新しない */ }
        });
    }

    // ---- カウントダウン ----
    let countdownTimer = null;
    function cancelCountdown() {
        if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
        banner.hidden = true;
    }
    function startCountdown(target) {
        cancelCountdown();
        let left = 5;
        const render = () => { bannerText.textContent = `次の動画: ${target.title}（${left}秒後に再生）`; };
        bannerGo.onclick = () => { cancelCountdown(); goTo(target); };
        bannerCancel.onclick = cancelCountdown;
        banner.hidden = false;
        render();
        countdownTimer = setInterval(() => {
            left--;
            if (left <= 0) { cancelCountdown(); goTo(target); } else render();
        }, 1000);
    }
    video.addEventListener("ended", () => {
        if (sleepEnd) { setSleep(""); toast("スリープタイマー: 次の動画へは進みません"); return; }
        if (!autoNext) return;
        const t = nextTarget();
        if (t) startCountdown(t);
        else toast("次の動画が見つかりませんでした");
    });
    // 見直し・シークをしたら、カウントダウンはやめる
    video.addEventListener("play", cancelCountdown);
    video.addEventListener("seeking", cancelCountdown);

    // ---- 再生に失敗したときの自動切替 ----
    // 順番: (1) 同じサーバーの別の画質(最大3回) → (2) 別のサーバー(未試行を順に) → (3) Edu再生 → あきらめる
    const FB_KEY = fbKey(videoId);
    const MAX_STREAM_SWITCHES = 3;
    const streamFailed = new Set();
    let streamSwitches = 0;

    function fbState() { return fbRead(videoId); }
    function fbSave(s) { fbWrite(videoId, s); }
    // いま使っているサーバー: ?server= の指定 → 画面の「サーバーを変える」で選ばれているもの(サーバーが使ったもの) → 優先順位の先頭
    function currentServer() {
        const s = qs.get("server");
        if (SERVERS.includes(s)) return s;
        const sel = document.getElementById("serverSelect");
        if (sel && SERVERS.includes(sel.value)) return sel.value;
        return serverOrder()[0];
    }

    function switchStream() {
        const sel = document.getElementById("qualitySelect");
        if (!sel || streamSwitches >= MAX_STREAM_SWITCHES) return false;
        streamFailed.add(sel.selectedIndex);
        const options = Array.from(sel.options).map((o, i) => ({
            i,
            auto: o.getAttribute("data-is-auto") === "true",
            hls: o.getAttribute("data-container") === "m3u8" || /\.m3u8|manifest/.test(o.value),
        }));
        const idx = pickNextStream(options, streamFailed);
        if (idx < 0) return false;
        streamSwitches++;
        sel.selectedIndex = idx;
        sel.dispatchEvent(new Event("change", { bubbles: true })); // ページ側の画質変更の処理がそのまま動く
        const name = sel.options[idx].getAttribute("data-name") || "別の画質";
        toast(`再生できないため、別の画質（${esc(name)}）に切り替えます`);
        return true;
    }

    function carryQuery() {
        const p = [];
        const list = qs.get("list");
        if (list && LIST_ID_RE.test(list)) p.push("list=" + encodeURIComponent(list));
        if (qs.get("autoplay") === "1") p.push("autoplay=1");
        return p.length ? "&" + p.join("&") : "";
    }

    function hopServer() {
        const st = fbState();
        const tried = new Set(st.servers);
        tried.add(currentServer());
        st.servers = Array.from(tried);
        const next = nextServer(st.servers, currentServer(), serverOrder());
        if (next) {
            fbSave(st);
            saveProgress(true);
            toast(`再生できないため、サーバーを「${esc(next)}」に切り替えます`);
            setTimeout(() => { location.href = `/wkt/watch/${videoId}?server=${encodeURIComponent(next)}${carryQuery()}`; }, 800);
            return;
        }
        if (!st.edu) {
            st.edu = true;
            fbSave(st);
            saveProgress(true);
            toast("どのサーバーでも再生できないため、Edu再生に切り替えます");
            setTimeout(() => { location.href = `/wkt/yt/edu/${videoId}`; }, 800);
            return;
        }
        ssDel(FB_KEY);
        toastError("すべての方法で再生できませんでした。時間をおいて、もう一度お試しください");
        const reload = document.getElementById("erroreloadButton");
        if (reload) reload.classList.remove("hidden");
    }

    // 同じ読み込み元の失敗が2回(<source> と <video> の両方など)届いても、1回として数える。
    // 別の読み込み元の失敗は、すぐ続いて届いてもそのまま処理する (画質を順に試すため)
    let lastFailKey = "";
    function onPlaybackFailure(reason, key) {
        if (key && key === lastFailKey) return;
        lastFailKey = key || "";
        console.warn("[wkt] 再生に失敗:", reason);
        if (switchStream()) return;
        hopServer();
    }

    // <source> の読み込み失敗は <source> 側で起きて、<video> には伝わらない (バブリングしない)。
    // キャプチャで受けると、<video> のエラーも <source> のエラーも拾える
    video.addEventListener("error", (e) => {
        const t = e.target;
        const key = (t && t.src) || video.currentSrc || "";
        onPlaybackFailure(video.error ? "MediaError " + video.error.code : "source error", key);
    }, true);

    // エラーも出さずに読み込みが進まないとき: 画面が見えている間、20秒間 readyState が 0 のままなら失敗とみなす
    let stuckSince = 0;
    setInterval(() => {
        if (document.hidden || video.ended || video.readyState > 0) { stuckSince = 0; return; }
        if (!stuckSince) { stuckSince = Date.now(); return; }
        if (Date.now() - stuckSince > 20000) { stuckSince = Date.now(); lastFailKey = ""; onPlaybackFailure("timeout", ""); }
    }, 2000);

    // 再生できたら、切替の記録を消す (次に失敗したときは、また最初から)
    let okMarked = false;
    video.addEventListener("timeupdate", () => {
        if (okMarked || video.paused || video.currentTime < 2) return;
        okMarked = true;
        ssDel(FB_KEY);
    });

    // ---- キーボードショートカット (Space / F / ← → はページ側の既存の処理に任せる) ----
    function seekBy(sec) {
        const d = video.duration;
        const t = video.currentTime + sec;
        video.currentTime = isFinite(d) ? Math.min(Math.max(0, t), d) : Math.max(0, t);
    }
    // window のキャプチャ段階で受ける (動画にフォーカスがあるとき、ブラウザ標準のキー操作と二重に動かないように)
    window.addEventListener("keydown", (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const el = document.activeElement;
        if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
        const k = e.key;
        let handled = true;
        if (e.shiftKey && (k === "N" || k === "n")) { const t = nextTarget(); if (t) goTo(t); else toast("次の動画が見つかりませんでした"); }
        else if (e.shiftKey && (k === "P" || k === "p")) { const t = prevTarget(); if (t) goTo(t); else toast("前の動画はありません"); }
        else if (k === "k" || k === "K") { if (video.paused) video.play().catch(() => {}); else video.pause(); }
        else if (k === "j" || k === "J") seekBy(-10);
        else if (k === "l" || k === "L") seekBy(10);
        else if (k === "m" || k === "M") video.muted = !video.muted;
        else if (k === "i" || k === "I") togglePip();
        else if (k === "a" || k === "A") abStep();
        else if (k === "c" || k === "C") toggleCaptionMenu();
        else if (k === "<" || k === ">") {
            const i = RATES.indexOf(RATES.includes(video.playbackRate) ? video.playbackRate : 1);
            const j = Math.min(RATES.length - 1, Math.max(0, i + (k === ">" ? 1 : -1)));
            video.playbackRate = RATES[j];
            toast(`再生速度 ${RATES[j]}x`);
        }
        else if (k === "," || k === ".") { video.pause(); seekBy((k === "." ? 1 : -1) / 30); } // shortcut: 30fps とみなす。実際のコマ数はブラウザから分からない
        else if (k === "?") alert(HELP);
        else if (/^[0-9]$/.test(k) && isFinite(video.duration)) video.currentTime = (video.duration * Number(k)) / 10;
        else handled = false;
        if (handled) { e.preventDefault(); e.stopPropagation(); }
    }, true);
})();
