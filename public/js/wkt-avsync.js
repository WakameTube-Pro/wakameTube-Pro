// ===== 映像と音声(別々のファイル)を、ずらさずに再生する =====
// 画質を上げると、YouTube は「映像だけ」と「音声だけ」を別のファイルで渡してくる。
// それを <video> と <audio> の2つのプレーヤーで同時に鳴らすので、2つの時計が少しずつずれていく
// (止まって読み込み待ちになる・タブが裏に回る・端末が重い、などでも広がる)。
// 「映像と音声が入った1つのファイル(統合)」なら、ずれることはない(ただし 360p まで)。
//
// そこで、映像を基準(マスター)にして、音声を追いかけさせ続ける。100ミリ秒ごとに、次の順で直す。
//   ずれ 0.03秒以内 … そのまま(耳では分からない)
//   0.03〜0.2秒   … 音声の速さを、最大 ±8% だけ変えて、飛ばさずに少しずつ追いつかせる(音の高さは変わらない)
//   0.2秒より大きい … 音声の位置をいちど合わせ直す(音が一瞬飛ぶ)
// 映像が読み込み待ちで止まったときは、音声も止めて、映像が動き出してから、位置を合わせて再開する
// (映像が止まっている間に、音声だけ先へ進まないように)。音声が読み込み待ちのときは、映像は止めない。
// 合わせ直しが続くとき(30秒に3回)は、onUnstable を呼ぶ(画面が「統合に切り替える」案内を出す)。
(function (root) {
    "use strict";
    var CFG = {
        DEAD: 0.03,            // これ以内のずれは直さない(秒)
        HARD: 0.2,             // これより大きいときは、位置を合わせ直す(秒)
        MAX_NUDGE: 0.08,       // 速さを変える最大の割合
        GAIN: 0.6,             // ずれ1秒あたりに、速さを変える割合
        TICK_MS: 100,
        COOLDOWN_MS: 600,      // 音声の位置を動かしたあと、これだけ待ってから、ずれを測る
        UNSTABLE_COUNT: 3,     // この回数の合わせ直しが
        UNSTABLE_WINDOW_MS: 30000, // この時間のうちに起きたら「ずれが続いている」
        UNSTABLE_QUIET_MS: 120000, // 案内を出したあと、しばらくは出さない
        STALL_MS: 4000,        // 音声が読み込み待ちになってから、これだけの間のずれは、通信のせいとみなす
    };

    // ずれ(音声 - 映像。プラスは音声が先)から、やることを決める。純粋な関数
    function plan(drift, baseRate, cfg) {
        cfg = cfg || CFG;
        if (!isFinite(drift)) return { kind: "none", rate: baseRate };
        var abs = Math.abs(drift);
        if (abs > cfg.HARD) return { kind: "seek", rate: baseRate };
        if (abs > cfg.DEAD) {
            var k = Math.max(-cfg.MAX_NUDGE, Math.min(cfg.MAX_NUDGE, drift * cfg.GAIN));
            return { kind: "nudge", rate: baseRate * (1 - k) };
        }
        return { kind: "ok", rate: baseRate };
    }

    // 「合わせ直しが、短い間に何回も起きた」ことを見つける。純粋な道具
    function UnstableTracker(count, windowMs, quietMs) {
        this.count = count; this.windowMs = windowMs; this.quietMs = quietMs;
        this.times = []; this.lastFired = -Infinity;
    }
    UnstableTracker.prototype.note = function (now) {
        var from = now - this.windowMs;
        this.times = this.times.filter(function (t) { return t >= from; });
        this.times.push(now);
        if (this.times.length >= this.count && now - this.lastFired >= this.quietMs) {
            this.lastFired = now; this.times = [];
            return true;
        }
        return false;
    };

    var Logic = { CFG: CFG, plan: plan, UnstableTracker: UnstableTracker };
    if (typeof module !== "undefined" && module.exports) module.exports = Logic;
    root.WktAvSyncLogic = Logic;
    if (typeof document === "undefined") return;

    // ================= ブラウザ側 =================
    function attach(video, audio, options) {
        options = options || {};
        var cfg = {};
        Object.keys(CFG).forEach(function (k) { cfg[k] = options[k] !== undefined ? options[k] : CFG[k]; });
        var tracker = new UnstableTracker(cfg.UNSTABLE_COUNT, cfg.UNSTABLE_WINDOW_MS, cfg.UNSTABLE_QUIET_MS);
        var stats = { hardSeeks: 0, nudges: 0, holds: 0, unstable: 0, lastDrift: 0, maxAbsDrift: 0 };
        var quietUntil = 0; // 音声の位置を動かした直後は、ずれを測らない
        // 音声の位置を動かすには、時間がかかる(読み込みが要る)。その間に映像は進んでしまうので、
        // 動かす先は「映像の位置 + 動かすのにかかる時間」にする。かかった時間は、動かすたびに測って覚える(移動の無限ループを防ぐ)
        var lat = 0.25;       // 動かすのにかかる時間の目安(秒)
        var pendingSeek = null;
        var audioWaitAt = -Infinity; // 音声が読み込み待ちになった最後の時刻(通信のせいのずれは、「続いている」に数えない)

        // 音声の元(src)が空のとき(統合・ライブ)は、何もしない
        function active() { var s = audio.getAttribute("src"); return !!s; }
        function baseRate() { return video.playbackRate || 1; }
        function now() { return Date.now(); }
        // t = 合わせたい位置(映像の、いまの位置)。lead が true で映像が動いているときは、かかる時間の分だけ先へ動かす
        function seekAudio(t, lead) {
            var target = t + (lead && !video.paused ? lat * baseRate() : 0);
            pendingSeek = { at: now() };
            try { audio.currentTime = Math.max(0, target); } catch (e) { /* 読み込み前は、あとで合わせる */ }
            quietUntil = now() + cfg.COOLDOWN_MS;
        }
        function setRate(r) { if (Math.abs(audio.playbackRate - r) > 0.0005) audio.playbackRate = r; }
        function playAudio() { var p = audio.play(); if (p && p.catch) p.catch(function () { /* 自動再生が許されないとき。次の周期で、もう一度試す */ }); }

        function tick() {
            if (!active() || audio.error) return;
            // 映像が止まっている(一時停止・終わり)ときは、音声も止める。位置もそろえておく
            if (video.paused || video.ended) {
                if (!audio.paused) audio.pause();
                return;
            }
            // 映像が動いていない(移動中・読み込み待ち)ときは、音声も止めて待つ
            if (video.seeking || video.readyState < 3) {
                if (!audio.paused) { audio.pause(); stats.holds++; }
                return;
            }
            // ここから、映像は動いている
            if (audio.seeking) return;
            if (audio.paused) {
                var d0 = audio.currentTime - video.currentTime;
                // 遅れが小さいうちは、動かさずに再生を始める(速さを変えて追いつく)。大きいときだけ動かす
                if (!isFinite(d0) || Math.abs(d0) > cfg.HARD) { seekAudio(video.currentTime, true); return; }
                setRate(baseRate());
                playAudio();
                return;
            }
            if (audio.readyState < 2) return; // 音声が読み込み待ち。映像は止めない(音声は、読み込めたら追いつく)
            if (now() < quietUntil) return;
            var drift = audio.currentTime - video.currentTime;
            stats.lastDrift = drift;
            if (Math.abs(drift) > stats.maxAbsDrift) stats.maxAbsDrift = Math.abs(drift);
            var p = plan(drift, baseRate(), cfg);
            if (p.kind === "seek") {
                stats.hardSeeks++;
                seekAudio(video.currentTime, true);
                setRate(baseRate());
                // 読み込み待ちでもないのに、これだけずれる = 統合に切り替えたほうがよいかもしれない
                if (now() - audioWaitAt > cfg.STALL_MS && tracker.note(now())) { stats.unstable++; if (options.onUnstable) options.onUnstable(stats); }
            } else if (p.kind === "nudge") {
                stats.nudges++;
                setRate(p.rate);
            } else {
                setRate(p.rate);
            }
        }

        // ---- 映像側の出来事: すぐに反応する(周期を待たない) ----
        var onVideo = {
            seeking: function () { if (active()) audio.pause(); },                      // 移動中は、古い位置の音を出さない
            seeked: function () { if (active()) seekAudio(video.currentTime, true); tick(); }, // 移動が終わったら、音声も同じ位置へ
            waiting: tick, playing: tick, play: tick,
            pause: function () { if (!active()) return; audio.pause(); if (Math.abs(audio.currentTime - video.currentTime) > cfg.DEAD) seekAudio(video.currentTime); },
            ended: function () { if (active()) audio.pause(); },
            ratechange: function () { if (active()) setRate(baseRate()); },
            emptied: function () { if (active()) audio.pause(); },                      // 映像の元が変わった
        };
        Object.keys(onVideo).forEach(function (k) { video.addEventListener(k, onVideo[k]); });
        var onAudio = {
            canplay: tick, loadedmetadata: tick, playing: tick,
            waiting: function () { if (!audio.seeking) audioWaitAt = now(); }, // 移動のときにも出るので、移動中は数えない
            stalled: function () { audioWaitAt = now(); },
            seeked: function () {   // 音声の移動が終わった: かかった時間を覚えて、少し落ち着いてから測る
                if (pendingSeek) {
                    var took = (now() - pendingSeek.at) / 1000 * baseRate();
                    lat = Math.max(0, Math.min(3, 0.5 * lat + 0.5 * took));
                    pendingSeek = null;
                }
                quietUntil = now() + 200;
                tick();
            },
        };
        Object.keys(onAudio).forEach(function (k) { audio.addEventListener(k, onAudio[k]); });
        var onVisible = function () { if (!document.hidden) { quietUntil = 0; tick(); } };   // 裏から戻ったら、すぐ測り直す
        document.addEventListener("visibilitychange", onVisible);
        var timer = setInterval(tick, cfg.TICK_MS);

        return {
            stats: stats,
            tick: tick,
            destroy: function () {
                clearInterval(timer);
                Object.keys(onVideo).forEach(function (k) { video.removeEventListener(k, onVideo[k]); });
                Object.keys(onAudio).forEach(function (k) { audio.removeEventListener(k, onAudio[k]); });
                document.removeEventListener("visibilitychange", onVisible);
            },
        };
    }

    root.WktAvSync = { attach: attach, plan: plan, CFG: CFG };
})(typeof window !== "undefined" ? window : globalThis);
