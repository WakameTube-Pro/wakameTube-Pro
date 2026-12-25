// ===== わかめtube NEXT: ショートフィード (/wkt/shorts) =====
// 本家 YouTube Shorts のような縦型フルスクリーンのフィード。
//   - 1本ずつスナップして上下に移動 (ホイール / スワイプ / ↑↓キー / j k)
//   - 表示中のショートだけ自動再生 (ループ)。隣の1本は先読みしておく
//   - 映像と音声が別々のストリームは、<audio> を裏で同期して鳴らす
//   - ストリームが取れない・再生できないときは YouTube の埋め込みに切り替える
//   - 末尾が近づいたら /wkt/back/search/more で続きを自動で足す (無限スクロール)
//   - いいね / 低評価 / コメント / 共有 / お気に入り / チャンネル登録 / ミュート
//   - URL は /wkt/shorts?q=...&v=動画ID に同期 (再読み込み・共有で同じショートから)
(function () {
    "use strict";

    const feed = document.getElementById("shortsFeed");
    if (!feed) return;

    const toastEl = document.getElementById("shortsToast");
    const commentsEl = document.getElementById("shortComments");
    const commentsBody = document.getElementById("shortCommentsBody");
    const reduceMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

    const query = feed.dataset.query || "";
    const initialId = feed.dataset.initial || "";
    let nextToken = feed.dataset.next || "";
    let nextExhausted = !nextToken;
    let nextBusy = false;
    let nextFailAt = 0;

    const MUTE_KEY = "wktShortsMuted";
    const REACTION_KEY = "wktShortReactions";
    const FAV_KEY = "wakametubefavorites";
    const SUB_KEY = "wktSubscriptions";

    let muted = true;
    try { muted = sessionStorage.getItem(MUTE_KEY) !== "0"; } catch (e) { muted = true; }

    let reactions = {};
    try {
        const r = JSON.parse(localStorage.getItem(REACTION_KEY) || "{}");
        reactions = r && typeof r === "object" && !Array.isArray(r) ? r : {};
    } catch (e) { reactions = {}; }

    function esc(s) {
        if (typeof window.wktEsc === "function") return window.wktEsc(s);
        return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }
    function readJson(key, fallback) {
        try {
            const v = JSON.parse(localStorage.getItem(key) || "null");
            return v && typeof v === "object" ? v : fallback;
        } catch (e) { return fallback; }
    }
    function safeImageUrl(u) {
        return /^(https?:)?\/\//i.test(String(u || "")) ? String(u) : "";
    }
    function safeChannelId(id) {
        return /^[A-Za-z0-9_-]{1,80}$/.test(String(id || "")) ? String(id) : "";
    }

    // ================= 状態 =================
    let slides = [];
    const seenKeys = new Set();
    let active = -1;
    const meta = new Map();      // 動画ID -> /wkt/back/shorts/:id の結果
    const loadingMeta = new Map(); // 動画ID -> Promise
    const commentsCache = new Map(); // 動画ID -> HTML
    let commentsOpen = false;
    let commentsSlide = null;
    let commentsReqSeq = 0;
    let lastFocusBeforeComments = null;

    function refreshSlides() {
        slides = Array.from(feed.querySelectorAll(".short-item"));
        slides.forEach((s) => { if (s.dataset.key) seenKeys.add(s.dataset.key); });
    }
    function activeSlide() { return slides[active] || null; }
    function videoOf(slide) { return slide ? slide.querySelector(".short-video") : null; }
    function audioOf(slide) { return slide ? slide.querySelector(".short-audio") : null; }
    function hasAudioTrack(slide) {
        const d = slide && slide._data;
        return !!(d && d.audioUrl && !d.combined);
    }

    // ================= お知らせ (トースト) =================
    let toastTimer = 0;
    function toast(msg, ms) {
        if (!toastEl) return;
        toastEl.textContent = msg;
        toastEl.classList.add("is-show");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toastEl.classList.remove("is-show"), ms || 2200);
    }

    // ================= ミュート =================
    function updateMuteUi() {
        feed.classList.toggle("is-unmuted", !muted);
        const label = muted ? "ミュートを解除" : "ミュートにする";
        slides.forEach((s) => {
            const b = s.querySelector('[data-act="mute"]');
            if (b) { b.setAttribute("aria-label", label); b.title = label; b.setAttribute("aria-pressed", String(!muted)); }
        });
    }
    function applyMutedToMedia() {
        slides.forEach((s) => {
            const v = videoOf(s);
            const a = audioOf(s);
            if (v) v.muted = muted;
            if (a) a.muted = muted;
        });
    }
    function toggleMute() {
        muted = !muted;
        try { sessionStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch (e) { /* 無視 */ }
        updateMuteUi();
        applyMutedToMedia();
        const s = activeSlide();
        if (s) {
            if (s.dataset.state === "ready") {
                const v = videoOf(s), a = audioOf(s);
                if (hasAudioTrack(s) && v && !v.paused) { a.muted = muted; a.play().catch(() => {}); }
            } else if (s.dataset.state === "embed") {
                const ifr = s.querySelector(".short-embed iframe");
                if (ifr) sendEmbed(ifr, muted ? "mute" : "unMute");
            }
        }
        toast(muted ? "ミュートしました" : "音声をオンにしました", 1400);
    }

    // ================= 埋め込み (フォールバック) =================
    function sendEmbed(iframe, func, args) {
        try {
            if (iframe && iframe.contentWindow) {
                iframe.contentWindow.postMessage(JSON.stringify({ event: "command", func: func, args: args || [] }), "*");
            }
        } catch (e) { /* 無視 */ }
    }
    function embedUrlFor(id) {
        const p = new URLSearchParams({
            autoplay: "1", mute: "1", controls: "0", loop: "1", playlist: id,
            playsinline: "1", rel: "0", iv_load_policy: "3", modestbranding: "1", fs: "0", enablejsapi: "1",
            origin: location.origin
        });
        return "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(id) + "?" + p.toString();
    }
    function useEmbed(slide, data) {
        const embed = slide.querySelector(".short-embed");
        const video = videoOf(slide);
        const audio = audioOf(slide);
        if (video) { try { video.pause(); } catch (e) {} video.hidden = true; }
        if (audio) { try { audio.pause(); } catch (e) {} }
        let url = (data && data.embedUrl) || embedUrlFor(slide.dataset.id);
        if (!/[?&]origin=/.test(url)) url += (url.indexOf("?") >= 0 ? "&" : "?") + "origin=" + encodeURIComponent(location.origin);
        slide.dataset.state = "embed";
        slide.classList.add("is-embed", "is-ready");
        slide.classList.remove("is-loading", "is-paused", "is-waiting");
        embed.innerHTML = "";
        const iframe = document.createElement("iframe");
        iframe.src = url;
        iframe.title = (data && data.title) || slide.dataset.title || "ショート動画";
        iframe.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture");
        iframe.setAttribute("allowfullscreen", "");
        iframe.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
        embed.appendChild(iframe);
        embed.hidden = false;
        iframe.addEventListener("load", () => {
            if (activeSlide() !== slide) sendEmbed(iframe, "pauseVideo");
            else if (muted) sendEmbed(iframe, "mute");
            else sendEmbed(iframe, "unMute");
        });
    }

    // ================= メタ情報とストリーム =================
    function fetchMeta(id) {
        if (meta.has(id)) return Promise.resolve(meta.get(id));
        if (loadingMeta.has(id)) return loadingMeta.get(id);
        const p = (async () => {
            const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => ctrl.abort(), 17000) : 0;
            try {
                const r = await fetch("/wkt/back/shorts/" + encodeURIComponent(id), {
                    credentials: "same-origin",
                    headers: { Accept: "application/json" },
                    signal: ctrl ? ctrl.signal : undefined
                });
                if (!r.ok) throw new Error("HTTP " + r.status);
                const data = await r.json();
                if (!data || !data.ok) throw new Error("bad response");
                meta.set(id, data);
                return data;
            } catch (e) {
                return null;
            } finally {
                if (timer) clearTimeout(timer);
                loadingMeta.delete(id);
            }
        })();
        loadingMeta.set(id, p);
        return p;
    }

    function prefetch(slide) {
        if (!slide) return;
        const id = slide.dataset.id;
        if (!id || meta.has(id) || slide._prepare) return;
        fetchMeta(id).catch(() => {});
    }

    function loadList(key) {
        const v = readJson(key, []);
        return Array.isArray(v) ? v : [];
    }
    function isFavorite(id) {
        if (typeof window.wktHas === "function") {
            try { return window.wktHas(FAV_KEY, { videoId: id }); } catch (e) { /* fallback */ }
        }
        return loadList(FAV_KEY).some((e) => e && e.videoId === id && !e.type);
    }
    function toggleFavorite(entry) {
        if (typeof window.wktToggleFav === "function") {
            try { return window.wktToggleFav(entry); } catch (e) { /* fallback */ }
        }
        const list = loadList(FAV_KEY);
        const at = list.findIndex((e) => e && e.videoId === entry.videoId && !e.type);
        if (at >= 0) { list.splice(at, 1); try { localStorage.setItem(FAV_KEY, JSON.stringify(list)); } catch (e) {} return false; }
        list.push(entry);
        try { localStorage.setItem(FAV_KEY, JSON.stringify(list)); } catch (e) {}
        return true;
    }
    function updateFavUi(slide) {
        const btn = slide.querySelector('[data-act="fav"]');
        if (!btn) return;
        const on = isFavorite(slide.dataset.id);
        btn.setAttribute("aria-pressed", String(on));
        btn.setAttribute("aria-label", on ? "お気に入りを解除" : "お気に入りに追加");
    }
    function updateReactionUi(slide) {
        const r = reactions[slide.dataset.id] || 0;
        const like = slide.querySelector('[data-act="like"]');
        const dislike = slide.querySelector('[data-act="dislike"]');
        if (like) {
            like.setAttribute("aria-pressed", String(r === 1));
            like.setAttribute("aria-label", r === 1 ? "高評価を取り消す" : "高評価");
        }
        if (dislike) {
            dislike.setAttribute("aria-pressed", String(r === -1));
            dislike.setAttribute("aria-label", r === -1 ? "低評価を取り消す" : "低評価");
        }
    }
    function loadSubs() {
        const v = readJson(SUB_KEY, {});
        return v && !Array.isArray(v) ? v : {};
    }
    function updateSubUi(slide) {
        const btn = slide.querySelector('[data-act="sub"]');
        const ch = slide._data && slide._data.channel;
        if (!btn || !ch || !ch.id) return;
        const on = !!loadSubs()[ch.id];
        btn.setAttribute("aria-pressed", String(on));
        btn.textContent = on ? "登録済み" : "登録";
        btn.setAttribute("aria-label", on ? "チャンネル登録を解除" : "チャンネル登録");
    }

    // 取得できた情報をスライドの表示に反映する
    function applyMeta(slide, data) {
        if (data) slide._data = data;
        const id = slide.dataset.id;
        const title = (data && data.title) || slide.dataset.title || "";
        if (title) {
            slide.dataset.title = title;
            slide.setAttribute("aria-label", title);
            slide.querySelector(".short-title").textContent = title;
        }
        const views = (data && data.views) || slide.dataset.views || "";
        const viewsEl = slide.querySelector(".short-views");
        if (viewsEl) viewsEl.textContent = views;
        const pubEl = slide.querySelector(".short-published");
        if (pubEl) pubEl.textContent = (data && data.published) || "";
        const countEl = slide.querySelector('[data-count="like"]');
        if (countEl) countEl.textContent = (data && data.likeCount) || "";

        const ch = data && data.channel;
        const chWrap = slide.querySelector(".short-channel");
        if (chWrap && ch && (ch.id || ch.name)) {
            const cid = safeChannelId(ch.id);
            const link = chWrap.querySelector(".short-channel-link");
            const img = chWrap.querySelector(".short-avatar");
            const name = chWrap.querySelector(".short-channel-name");
            name.textContent = ch.name || "";
            const icon = safeImageUrl(ch.icon);
            if (icon) { img.src = icon; img.alt = ch.name || ""; img.hidden = false; }
            else { img.removeAttribute("src"); img.hidden = true; }
            if (cid) link.href = "/wkt/c/" + encodeURIComponent(cid);
            else link.removeAttribute("href");
            chWrap.hidden = false;
            updateSubUi(slide);
        }
        updateReactionUi(slide);
        updateFavUi(slide);
    }

    // 動画のイベント (再生・停止・進捗・ループ) は、最初に使うときに1回だけ付ける
    function bindVideoEvents(slide) {
        const video = videoOf(slide);
        if (!video || video._shortsBound) return;
        video._shortsBound = true;
        const audio = audioOf(slide);

        video.addEventListener("play", () => {
            slide.classList.remove("is-paused");
            if (activeSlide() === slide && hasAudioTrack(slide) && audio && audio.src) {
                audio.muted = muted;
                try { audio.currentTime = video.currentTime || 0; } catch (e) { /* 無視 */ }
                audio.play().catch(() => {});
            }
        });
        video.addEventListener("pause", () => {
            slide.classList.add("is-paused");
            if (audio) { try { audio.pause(); } catch (e) { /* 無視 */ } }
        });
        video.addEventListener("playing", () => {
            slide.classList.remove("is-waiting", "is-paused");
        });
        video.addEventListener("waiting", () => {
            if (activeSlide() === slide) slide.classList.add("is-waiting");
        });
        video.addEventListener("timeupdate", () => {
            if (activeSlide() !== slide) return;
            const bar = slide.querySelector(".short-progress span");
            if (bar) {
                const dur = video.duration;
                bar.style.width = (isFinite(dur) && dur > 0 ? Math.min(100, (video.currentTime / dur) * 100) : 0) + "%";
            }
            if (hasAudioTrack(slide) && audio && audio.src && !audio.paused) {
                if (Math.abs(video.currentTime - audio.currentTime) > 0.35) {
                    try { audio.currentTime = video.currentTime; } catch (e) { /* 無視 */ }
                }
            }
        });
        // loop 属性は使わず、終わったら頭に戻して再生し直す (裏の音声も一緒に戻すため)
        video.addEventListener("ended", () => {
            if (activeSlide() !== slide) return;
            try { video.currentTime = 0; } catch (e) { /* 無視 */ }
            if (hasAudioTrack(slide) && audio) { try { audio.currentTime = 0; } catch (e) { /* 無視 */ } }
            playSlide(slide);
        });
    }

    // ストリームを <video> にセットし、最初のフレームが読めるまで待つ。成功したら true
    function attachStream(slide, data) {
        return new Promise((resolve) => {
            const video = videoOf(slide);
            const audio = audioOf(slide);
            bindVideoEvents(slide);
            let settled = false;
            const finish = (ok) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                video.removeEventListener("loadeddata", onLoaded);
                video.removeEventListener("error", onError);
                resolve(ok);
            };
            const onLoaded = () => {
                slide.dataset.state = "ready";
                slide.classList.add("is-ready");
                finish(true);
            };
            const onError = () => finish(false);
            const timer = setTimeout(() => finish(false), 15000);
            video.addEventListener("loadeddata", onLoaded);
            video.addEventListener("error", onError);
            video.muted = muted;
            video.loop = false;
            video.preload = "auto";
            try {
                video.src = data.streamUrl;
                video.load();
            } catch (e) {
                finish(false);
                return;
            }
            // 映像のみのストリームなら、音声トラックを別に用意する
            if (!data.combined && data.audioUrl) {
                audio.muted = muted;
                audio.preload = "auto";
                try { audio.src = data.audioUrl; audio.load(); } catch (e) { /* 無視 */ }
            } else {
                try { audio.removeAttribute("src"); audio.load(); } catch (e) { /* 無視 */ }
            }
        });
    }

    function prepare(slide) {
        const state = slide.dataset.state || "idle";
        if (state === "ready" || state === "embed") return Promise.resolve();
        if (slide._prepare) return slide._prepare;
        slide.classList.add("is-loading");
        slide._prepare = (async () => {
            const data = await fetchMeta(slide.dataset.id);
            applyMeta(slide, data);
            if (!data || !data.streamUrl) {
                useEmbed(slide, data);
                return;
            }
            const ok = await attachStream(slide, data);
            if (!ok) useEmbed(slide, data);
        })().catch(() => {
            useEmbed(slide, slide._data || null);
        }).finally(() => {
            slide.classList.remove("is-loading");
            slide._prepare = null;
        });
        return slide._prepare;
    }

    function playSlide(slide) {
        if (!slide || slide.dataset.state !== "ready") return;
        const video = videoOf(slide);
        if (!video || !video.src) return;
        const audio = audioOf(slide);
        video.muted = muted;
        if (audio) audio.muted = muted;
        const startAudio = () => {
            if (!hasAudioTrack(slide) || !audio || !audio.src) return;
            try { audio.currentTime = video.currentTime || 0; } catch (e) { /* 無視 */ }
            audio.play().catch(() => {});
        };
        let p;
        try { p = video.play(); } catch (e) { slide.classList.add("is-paused"); return; }
        if (p && typeof p.then === "function") {
            p.then(startAudio).catch(() => {
                // 自動再生がブロックされた (主に音声オン時)。タップ待ちの表示にする
                if (activeSlide() === slide) slide.classList.add("is-paused");
            });
        } else {
            startAudio();
        }
    }

    function pauseSlide(slide, reset) {
        if (!slide) return;
        const video = videoOf(slide);
        const audio = audioOf(slide);
        if (video) { try { video.pause(); } catch (e) { /* 無視 */ } }
        if (audio) { try { audio.pause(); } catch (e) { /* 無視 */ } }
        if (reset) {
            try { if (video) { video.currentTime = 0; } } catch (e) { /* 無視 */ }
            try { if (audio) { audio.currentTime = 0; } } catch (e) { /* 無視 */ }
        }
        const ifr = slide.querySelector(".short-embed iframe");
        if (ifr) sendEmbed(ifr, "pauseVideo");
    }

    // 表示から遠ざかったスライドは、読み込み済みのストリームを手放す (メモリ・帯域の節約)
    function releaseSlide(slide) {
        if (!slide) return;
        if (slide === activeSlide()) return;
        if (slide._prepare) return; // 読み込み中はそのまま
        const st = slide.dataset.state;
        if (st === "idle") return;
        pauseSlide(slide, true);
        const video = videoOf(slide);
        const audio = audioOf(slide);
        if (video) { try { video.removeAttribute("src"); video.load(); } catch (e) { /* 無視 */ } }
        if (audio) { try { audio.removeAttribute("src"); audio.load(); } catch (e) { /* 無視 */ } }
        const embed = slide.querySelector(".short-embed");
        if (embed) { embed.hidden = true; embed.innerHTML = ""; }
        slide.dataset.state = "idle";
        slide.classList.remove("is-ready", "is-loading", "is-paused", "is-waiting", "is-embed");
        const bar = slide.querySelector(".short-progress span");
        if (bar) bar.style.width = "0%";
    }

    function ensureReadyAndPlay(slide) {
        if (!slide) return;
        const st = slide.dataset.state || "idle";
        if (st === "ready") { playSlide(slide); return; }
        if (st === "embed") {
            const ifr = slide.querySelector(".short-embed iframe");
            if (ifr) {
                sendEmbed(ifr, "playVideo");
                sendEmbed(ifr, muted ? "mute" : "unMute");
            }
            return;
        }
        prepare(slide).then(() => {
            if (activeSlide() !== slide) return;
            if (slide.dataset.state === "ready") {
                playSlide(slide);
            } else if (slide.dataset.state === "embed") {
                const ifr = slide.querySelector(".short-embed iframe");
                if (ifr) {
                    sendEmbed(ifr, "playVideo");
                    sendEmbed(ifr, muted ? "mute" : "unMute");
                }
            }
        });
    }

    function togglePlay(slide) {
        if (!slide) return;
        if (slide.dataset.state === "embed") {
            const ifr = slide.querySelector(".short-embed iframe");
            if (ifr) sendEmbed(ifr, "playVideo");
            return;
        }
        if (slide.dataset.state !== "ready") { ensureReadyAndPlay(slide); return; }
        const video = videoOf(slide);
        const audio = audioOf(slide);
        if (!video) return;
        if (video.paused) {
            slide.classList.remove("is-paused");
            playSlide(slide);
        } else {
            video.pause();
            if (audio) audio.pause();
        }
    }

    // ================= 現在のショートの切り替え =================
    function syncUrl(slide) {
        const id = slide.dataset.id;
        let url = "/wkt/shorts?";
        if (query) url += "q=" + encodeURIComponent(query) + "&";
        url += "v=" + encodeURIComponent(id);
        try { history.replaceState(history.state, "", url); } catch (e) { /* 無視 */ }
        const title = slide.dataset.title || (slide._data && slide._data.title) || "";
        document.title = (title ? title + " - " : "") + "ショート - わかめtube NEXT";
    }

    function setActive(index) {
        if (index < 0 || index >= slides.length) return;
        if (index === active) {
            ensureReadyAndPlay(slides[index]);
            return;
        }
        const prev = activeSlide();
        if (prev) {
            pauseSlide(prev, false);
            prev.classList.remove("is-active", "is-paused", "is-waiting");
            prev.inert = true;
            prev.setAttribute("aria-hidden", "true");
        }
        active = index;
        const cur = slides[index];
        cur.classList.add("is-active");
        cur.inert = false;
        cur.removeAttribute("aria-hidden");
        ensureReadyAndPlay(cur);
        prefetch(slides[index + 1]);
        syncUrl(cur);
        // 遠いスライドは解放
        for (let i = 0; i < slides.length; i++) {
            if (Math.abs(i - index) > 2) releaseSlide(slides[i]);
        }
        // 末尾が近づいたら続きを読む
        if (index >= slides.length - 4) loadMore();
    }

    let smoothTimer = 0;
    function animateTo(index) {
        const top = index * feed.clientHeight;
        const smooth = !reduceMotion.matches;
        if (!smooth) {
            feed.scrollTop = top;
            return;
        }
        // スナップが効いたままだと途中で引っかかるので、なめらかスクロールの間だけ外す
        feed.classList.add("is-scrolling-smooth");
        if (typeof feed.scrollTo === "function") feed.scrollTo({ top: top, behavior: "smooth" });
        else feed.scrollTop = top;
        clearTimeout(smoothTimer);
        smoothTimer = setTimeout(() => {
            feed.classList.remove("is-scrolling-smooth");
            const cur = activeSlide();
            if (cur) feed.scrollTop = active * feed.clientHeight;
        }, 460);
    }

    function go(index) {
        const max = slides.length - 1;
        if (index > max) {
            if (nextToken && !nextExhausted) {
                loadMore().then((added) => {
                    const target = Math.min(index, slides.length - 1);
                    if (target > max) animateTo(target);
                    else if (!added) animateTo(max);
                    else animateTo(target);
                });
                return;
            }
            if (nextExhausted && max > 0) toast("最後まで見ました。最初のショートに戻ります", 1800);
            animateTo(0);
            return;
        }
        if (index < 0) return;
        animateTo(index);
    }

    // ================= 続きの読み込み (無限スクロール) =================
    async function loadMore() {
        if (nextBusy || nextExhausted || !nextToken) return false;
        if (Date.now() - nextFailAt < 4000) return false;
        nextBusy = true;
        try {
            const r = await fetch("/wkt/back/search/more?t=" + encodeURIComponent(nextToken), {
                credentials: "same-origin",
                headers: { Accept: "application/json" }
            });
            if (r.status === 410) {
                nextExhausted = true;
                nextToken = "";
                toast("続きの有効期限が切れました。「おすすめ」から読み込み直してください", 3200);
                return false;
            }
            if (!r.ok) throw new Error("HTTP " + r.status);
            const data = await r.json();
            const tpl = document.createElement("template");
            tpl.innerHTML = data.html || "";
            const before = slides.length;
            Array.from(tpl.content.querySelectorAll(".short-item")).forEach((el) => {
                const key = el.dataset.key || "";
                const id = el.dataset.id || "";
                if (!id || (key && seenKeys.has(key))) return;
                if (key) seenKeys.add(key);
                el.inert = true;
                el.setAttribute("aria-hidden", "true");
                feed.appendChild(el);
            });
            refreshSlides();
            nextToken = data.next || "";
            if (!nextToken) nextExhausted = true;
            const added = slides.length - before;
            if (added > 0 && active >= 0) prefetch(slides[active + 1]);
            return added > 0;
        } catch (e) {
            nextFailAt = Date.now();
            return false;
        } finally {
            nextBusy = false;
        }
    }

    // ================= スクロール・ホイール・キーボード =================
    let rafPending = false;
    feed.addEventListener("scroll", () => {
        if (rafPending) return;
        rafPending = true;
        requestAnimationFrame(() => {
            rafPending = false;
            if (!slides.length) return;
            const h = feed.clientHeight || 1;
            const idx = Math.max(0, Math.min(slides.length - 1, Math.round(feed.scrollTop / h)));
            if (idx !== active) setActive(idx);
        });
    }, { passive: true });

    // マウスホイール: 1回の操作で1本だけ進む (本家 Shorts と同じ)
    let wheelAcc = 0;
    let wheelLockUntil = 0;
    let wheelResetTimer = 0;
    feed.addEventListener("wheel", (e) => {
        if (e.ctrlKey) return; // ピンチズームは邪魔しない
        const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
        if (Math.abs(dy) < Math.abs(e.deltaX)) return; // 横スクロールは無視
        e.preventDefault();
        const now = (window.performance && performance.now) ? performance.now() : Date.now();
        if (now < wheelLockUntil) return;
        wheelAcc += dy;
        clearTimeout(wheelResetTimer);
        wheelResetTimer = setTimeout(() => { wheelAcc = 0; }, 160);
        if (Math.abs(wheelAcc) < 24) return;
        const dir = wheelAcc > 0 ? 1 : -1;
        wheelAcc = 0;
        wheelLockUntil = now + 520;
        go(active + dir);
    }, { passive: false });

    let resizeTimer = 0;
    window.addEventListener("resize", () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            if (active < 0 || !feed.clientHeight) return;
            feed.classList.add("is-scrolling-smooth");
            feed.scrollTop = active * feed.clientHeight;
            requestAnimationFrame(() => feed.classList.remove("is-scrolling-smooth"));
        }, 120);
    });

    document.addEventListener("keydown", (e) => {
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
        const t = e.target;
        const tag = t && t.tagName ? t.tagName.toLowerCase() : "";
        const typing = tag === "input" || tag === "textarea" || tag === "select" || (t && t.isContentEditable);
        if (typing) {
            if (e.key === "Escape") { try { t.blur(); } catch (err) { /* 無視 */ } }
            return;
        }
        if (commentsOpen) {
            if (e.key === "Escape") { e.preventDefault(); closeComments(); }
            return;
        }
        if ((e.key === " " || e.key === "Spacebar" || e.key === "Enter") && t && t.closest && t.closest("button, a, [role='button']")) {
            return; // フォーカス中のボタン・リンクの操作を優先
        }
        if (e.key === "ArrowDown" || e.key === "PageDown" || (e.key === "j" && !e.shiftKey)) {
            e.preventDefault(); go(active + 1);
        } else if (e.key === "ArrowUp" || e.key === "PageUp" || (e.key === "k" && !e.shiftKey)) {
            e.preventDefault(); go(active - 1);
        } else if (e.key === " " || e.key === "Spacebar") {
            e.preventDefault(); togglePlay(activeSlide());
        } else if (e.key === "m" || e.key === "M") {
            toggleMute();
        } else if (e.key === "Home") {
            e.preventDefault(); go(0);
        } else if (e.key === "End") {
            e.preventDefault(); go(slides.length - 1);
        }
    });

    // タブが隠れている間は再生を止め、戻ったら再開する
    let resumeOnVisible = false;
    document.addEventListener("visibilitychange", () => {
        const s = activeSlide();
        if (!s) return;
        if (document.hidden) {
            if (s.dataset.state === "ready") {
                const v = videoOf(s);
                resumeOnVisible = !!(v && !v.paused);
                pauseSlide(s, false);
            } else if (s.dataset.state === "embed") {
                resumeOnVisible = true;
                const ifr = s.querySelector(".short-embed iframe");
                if (ifr) sendEmbed(ifr, "pauseVideo");
            }
        } else if (resumeOnVisible) {
            resumeOnVisible = false;
            if (activeSlide() !== s) return;
            if (s.dataset.state === "ready") playSlide(s);
            else if (s.dataset.state === "embed") {
                const ifr = s.querySelector(".short-embed iframe");
                if (ifr) sendEmbed(ifr, "playVideo");
            }
        }
    });

    // ================= 操作 (いいね・コメント・共有 など) =================
    function bump(btn) {
        if (!btn) return;
        btn.classList.remove("is-bump");
        void btn.offsetWidth;
        btn.classList.add("is-bump");
    }

    function onReact(slide, value, btn) {
        const id = slide.dataset.id;
        const prev = reactions[id] || 0;
        const now = prev === value ? 0 : value;
        if (now === 0) delete reactions[id]; else reactions[id] = now;
        try { localStorage.setItem(REACTION_KEY, JSON.stringify(reactions)); } catch (e) { /* 無視 */ }
        updateReactionUi(slide);
        if (now === value) {
            toast(value === 1 ? "高評価しました" : "低評価しました");
            bump(btn);
        } else {
            toast("評価を取り消しました");
        }
    }

    async function onFav(slide, btn) {
        const id = slide.dataset.id;
        let data = slide._data || meta.get(id) || null;
        if (!data) {
            data = await fetchMeta(id);
            if (data) applyMeta(slide, data);
        }
        const ch = (data && data.channel) || {};
        const entry = {
            videoId: id,
            channelId: esc(ch.id || ""),
            channelName: esc(ch.name || ""),
            videoTitle: esc((data && data.title) || slide.dataset.title || ""),
            channelIcon: esc(ch.icon || ""),
            viewCount: esc((data && data.views) || slide.dataset.views || ""),
            published: esc((data && data.published) || "")
        };
        const now = toggleFavorite(entry);
        if (btn) btn.setAttribute("aria-pressed", String(now));
        toast(now ? "お気に入りに追加しました" : "お気に入りを解除しました");
        bump(btn);
    }

    function onSub(slide, btn) {
        const ch = slide._data && slide._data.channel;
        if (!ch || !safeChannelId(ch.id)) { toast("チャンネル情報を取得中です"); return; }
        const subs = loadSubs();
        let now;
        if (subs[ch.id]) { delete subs[ch.id]; now = false; }
        else { subs[ch.id] = { id: ch.id, name: ch.name || "", icon: ch.icon || "" }; now = true; }
        try { localStorage.setItem(SUB_KEY, JSON.stringify(subs)); } catch (e) { /* 無視 */ }
        if (btn) {
            btn.setAttribute("aria-pressed", String(now));
            btn.textContent = now ? "登録済み" : "登録";
            btn.setAttribute("aria-label", now ? "チャンネル登録を解除" : "チャンネル登録");
        }
        toast(now ? "チャンネルを登録しました" : "チャンネル登録を解除しました");
    }

    async function shareSlide(slide) {
        const id = slide.dataset.id;
        const title = (slide._data && slide._data.title) || slide.dataset.title || "ショート";
        const url = location.origin + "/wkt/shorts?v=" + encodeURIComponent(id);
        const coarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
        if (coarse && navigator.share) {
            try {
                await navigator.share({ title: title + " - わかめtube NEXT", url: url });
                return;
            } catch (e) {
                if (e && e.name === "AbortError") return;
            }
        }
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(url);
                toast("リンクをコピーしました");
                return;
            }
        } catch (e) { /* プロンプトへ */ }
        window.prompt("このショートのリンクをコピーしてください", url);
    }

    // ---------- コメントの引き出し ----------
    function closeComments() {
        if (!commentsOpen) return;
        commentsOpen = false;
        commentsRequestSeq++;
        commentsEl.hidden = true;
        commentsBody.innerHTML = "";
        const btn = commentsSlide && commentsSlide.querySelector('[data-act="comment"]');
        if (btn && btn.focus) { try { btn.focus({ preventScroll: true }); } catch (e) { /* 無視 */ } }
        commentsSlide = null;
    }
    let commentsRequestSeq = 0;
    async function loadComments(slide) {
        const id = slide.dataset.id;
        const seq = ++commentsRequestSeq;
        if (commentsCache.has(id)) {
            commentsBody.innerHTML = commentsCache.get(id);
            return;
        }
        commentsBody.innerHTML = '<p class="short-comments-note">コメントを取得中...</p>';
        try {
            const r = await fetch("/wkt/back/comment/" + encodeURIComponent(id), { credentials: "same-origin" });
            if (!r.ok) throw new Error("HTTP " + r.status);
            const text = await r.text();
            if (seq !== commentsRequestSeq) return;
            const doc = new DOMParser().parseFromString(text, "text/html");
            doc.querySelectorAll("script").forEach((s) => s.remove());
            const html = doc.body.textContent.trim() ? doc.body.innerHTML : '<p class="short-comments-note">コメントはまだありません。</p>';
            commentsCache.set(id, html);
            commentsBody.innerHTML = html;
        } catch (e) {
            if (seq !== commentsRequestSeq) return;
            commentsBody.innerHTML = "";
            const p = document.createElement("p");
            p.className = "short-comments-note";
            p.textContent = "コメントを取得できませんでした。";
            const retry = document.createElement("button");
            retry.type = "button";
            retry.className = "shorts-btn is-ghost";
            retry.style.margin = "8px";
            retry.textContent = "再試行";
            retry.addEventListener("click", () => { if (commentsOpen && commentsSlide === slide) loadComments(slide); });
            commentsBody.append(p, retry);
        }
    }
    function openComments(slide) {
        if (commentsOpen && commentsSlide === slide) { closeComments(); return; }
        lastFocusBeforeComments = document.activeElement;
        commentsOpen = true;
        commentsSlide = slide;
        commentsEl.hidden = false;
        const panel = commentsEl.querySelector(".short-comments-panel");
        if (panel && panel.focus) { try { panel.focus({ preventScroll: true }); } catch (e) { /* 無視 */ } }
        loadComments(slide);
    }
    if (commentsEl) {
        commentsEl.addEventListener("click", (e) => {
            if (e.target.closest && e.target.closest("[data-close-comments]")) closeComments();
        });
    }

    // ---------- フィード内のクリック ----------
    feed.addEventListener("click", (e) => {
        const t = e.target;
        const slide = t.closest && t.closest(".short-item");
        if (!slide) return;
        const actBtn = t.closest("[data-act]");
        if (actBtn) {
            e.preventDefault();
            e.stopPropagation();
            const act = actBtn.dataset.act;
            if (act === "like") onReact(slide, 1, actBtn);
            else if (act === "dislike") onReact(slide, -1, actBtn);
            else if (act === "comment") openComments(slide);
            else if (act === "share") shareSlide(slide);
            else if (act === "fav") onFav(slide, actBtn);
            else if (act === "mute") toggleMute();
            else if (act === "sub") onSub(slide, actBtn);
            return;
        }
        // リンク・ボタン・埋め込みプレーヤーの上は、それぞれの動作に任せる
        if (t.closest("a, button, input, textarea, iframe, .short-embed")) return;
        if (activeSlide() !== slide) return;
        const sel = window.getSelection && window.getSelection();
        if (sel && String(sel).trim()) return; // テキスト選択中は無視
        togglePlay(slide);
    });

    // ================= 初期化 =================
    function init() {
        refreshSlides();
        if (!slides.length) return;

        slides.forEach((s) => {
            s.inert = true;
            s.setAttribute("aria-hidden", "true");
            updateReactionUi(s);
            updateFavUi(s);
        });
        updateMuteUi();

        let start = 0;
        if (initialId) {
            const at = slides.findIndex((s) => s.dataset.id === initialId);
            if (at >= 0) start = at;
        }
        const jump = () => {
            feed.classList.add("is-scrolling-smooth");
            feed.scrollTop = start * feed.clientHeight;
            requestAnimationFrame(() => feed.classList.remove("is-scrolling-smooth"));
        };
        jump();
        setActive(start);

        // レイアウト確定後にもう一度位置を合わせる
        requestAnimationFrame(() => {
            feed.classList.add("is-scrolling-smooth");
            feed.scrollTop = active * feed.clientHeight;
            feed.classList.remove("is-scrolling-smooth");
        });

        if (muted) {
            setTimeout(() => {
                if (!document.hidden && muted && active >= 0) {
                    toast("ミュートで再生中です。右上のボタンで音声をオンにできます", 3600);
                }
            }, 1000);
        }
    }

    init();
})();
