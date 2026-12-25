// ===== 冬の演出: 雪と雪だるま (12/1〜2月末だけ。毎年出る) =====
// server/theme.js が、ライト/ダークの切り替えと同じ画面に入れる。クリスマスの見た目(🎄)とは別の設定で、最初はオン。
// オフにしたことは、その冬のぶんだけ覚える(localStorage の wktWinterOff = 冬が始まった年)。次の冬は、またオンから始まる。
// ホームでは、検索欄の上に雪が積もる。雪をつかんで転がすと雪玉が大きくなり、2段に重ねると顔と腕、
// 3段でマフラーが付く。強くぶつけたり、4段目を乗せたりすると崩れて、雪の山に戻る。
// 計算は、検索欄の左上を原点にした座標で行う(スクロールしても、そのまま付いてくる)。
(function () {
    "use strict";
    var now = new Date(), month = now.getMonth(); // 端末の日付で判断する (0 = 1月)
    // 期間: 12月・1月・2月。ページの中の枠(/wkt/back/…)と、再生中かが分からない Edu / nocookie(/wkt/yt/…)には出さない
    if ((month !== 11 && month > 1) || /^\/wkt\/(back|yt)\//.test(location.pathname)) return;

    var KEY = "wktWinterOff", season = String(now.getFullYear() - (month === 11 ? 0 : 1)), root = document.documentElement, on = true;
    try { on = localStorage.getItem(KEY) !== season; } catch (e) { /* 読めなければ、オンのまま */ }

    var still = window.matchMedia("(prefers-reduced-motion: reduce)"); // 動きを減らす設定: 雪は降らせない(つかんで遊ぶことはできる)
    var STEP = 3, DEPTH = 9, FALL_MAX = 13, HIGH = 46, FLAKES = 90, BALLS = 14, G = 1100;
    var HARD = 750, SPLAT = 950; // 雪玉どうし / 地面に、これより速く当たると崩れる(px/秒)
    var canvas, ctx, box, W = 0, H = 0, raf = 0, last = 0, playing = false;
    var pile = [], flakes = [], balls = [], bits = [], held = null, boxW = 0;

    var style = document.createElement("style");
    style.textContent =
        ".wkt-winter{position:fixed;left:0;top:0;pointer-events:none;z-index:30}" + // 30: 再生方法の設定画面(40以上)より下
        "html.wkt-snow-grab,html.wkt-snow-grab *{cursor:grab!important}html.wkt-snow-held,html.wkt-snow-held *{cursor:grabbing!important}" +
        ".wkt-winter-btn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:2.25rem;height:2.5rem;padding:0;border:0;border-radius:.5rem;background:none;font-size:1.25rem;cursor:pointer;filter:grayscale(1);opacity:.5}" +
        ".wkt-winter-btn[aria-pressed=\"true\"]{filter:none;opacity:1}" +
        ".wkt-winter-btn:focus-visible{outline:2px solid #60a5fa;outline-offset:2px}" +
        // 狭い画面では、ホームのヘッダーにボタンが入るように、カウンター画像を隠す(読み込みはされる)。🎄 も並ぶ間は、幅の基準が広い
        "@media (max-width:" + (month === 11 && now.getDate() <= 25 ? 399 : 359) + "px){.wkt-counter{display:none}}";
    document.head.appendChild(style);

    var rand = function (a, b) { return a + Math.random() * (b - a); };
    var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };

    // ----- 積もる場所(ホームの検索欄) -----
    function rect() {
        if (!box) return null;
        var r = box.getBoundingClientRect();
        return r.width > 0 ? r : null;
    }
    // 固定ヘッダーの下の端。スクロールして検索欄が隠れたら、積もった雪も隠す
    function headerBottom() {
        var h = document.querySelector(".wkt-hdr");
        return h ? Math.max(0, h.getBoundingClientRect().bottom) : 0;
    }
    function maxR() { return W < 480 ? 18 : 24; }
    // 検索欄の角は丸いので、端では、ふちに沿って下がる
    function edge(r, x) {
        var R = r.height / 2, d = clamp(Math.min(x, r.width - x), 0, R);
        return R - Math.sqrt(Math.max(0, R * R - (R - d) * (R - d)));
    }
    function column(x) { return clamp(Math.round(x / STEP), 0, pile.length - 1); }
    function surface(r, x) { return edge(r, x) - (pile[column(x)] || 0); }
    // 半径 rad の雪玉が、x の位置で乗る高さ(中心の y)。検索欄の外なら null(落ちる)
    function support(r, x, rad) {
        if (x < -2 || x > r.width + 2) return null;
        var best = Infinity;
        for (var dx = -rad * 0.7; dx <= rad * 0.7; dx += STEP) {
            var sx = x + dx;
            if (sx >= 0 && sx <= r.width) best = Math.min(best, surface(r, sx) - Math.sqrt(rad * rad - dx * dx));
        }
        return best === Infinity ? null : best + 1.5;
    }
    function fitPile(r) {
        var n = Math.max(2, Math.round(r.width / STEP) + 1);
        if (n === pile.length) return;
        var old = pile, k = boxW ? r.width / boxW : 1;
        pile = [];
        for (var i = 0; i < n; i++) pile.push(old.length ? old[Math.floor(i * old.length / n)] : DEPTH + Math.sin(i / 5) * 1.5 + Math.sin(i / 2.3) * 0.6 + rand(-0.4, 0.4));
        balls.forEach(function (b) { b.x *= k; });
        boxW = r.width;
    }
    function addSnow(x, area, half) { // area (px²) を、幅 ±half の山にして足す
        var c = column(x), n = Math.max(1, Math.round(half / STEP)), weights = [], sum = 0;
        for (var i = -n; i <= n; i++) { var w = Math.cos(i / (n + 1) * Math.PI / 2); weights.push(w); sum += w; }
        for (var j = -n; j <= n; j++) {
            var at = c + j;
            if (at >= 0 && at < pile.length) pile[at] = Math.min(HIGH, pile[at] + area * weights[j + n] / sum / STEP);
        }
    }
    function takeSnow(x, half) {
        var c = column(x), n = Math.round(half / STEP), got = 0;
        for (var i = c - n; i <= c + n; i++) {
            if (i < 0 || i >= pile.length) continue;
            var t = Math.max(0, pile[i] - 1);
            pile[i] -= t;
            got += t * STEP;
        }
        return got;
    }
    function grow(b, area) { b.r = Math.min(maxR(), Math.sqrt(b.r * b.r + area / Math.PI)); }
    // 高すぎる所は、まわりに崩れる
    function relax() {
        for (var i = 1; i < pile.length; i++) {
            var d = pile[i] - pile[i - 1], over = Math.abs(d) - 2.4;
            if (over > 0) { var m = (d > 0 ? over : -over) / 2; pile[i] -= m; pile[i - 1] += m; }
        }
    }

    // ----- 雪玉と雪だるま -----
    function ball(x, y, rad) {
        return { x: x, y: y, r: rad, vx: 0, vy: 0, angle: rand(0, 6.3), seed: rand(0, 6.3), rest: false, under: null, above: null, off: 0, dead: false };
    }
    function bottomOf(b) { while (b.under) b = b.under; return b; }
    function stackOf(b) { var list = []; for (b = bottomOf(b); b; b = b.above) list.push(b); return list; }
    function detach(b) { // b を外す。上に乗っていた玉は落ちる
        if (b.under) { b.under.above = null; b.under = null; }
        if (b.above) { b.above.under = null; b.above.rest = false; b.above = null; }
        b.rest = false;
    }
    function puff(x, y, n, color) {
        for (var i = 0; i < n; i++) bits.push({ x: x, y: y, vx: rand(-130, 130), vy: rand(-200, -20), r: rand(1, 2.6), life: rand(0.4, 0.8), color: color });
    }
    // 崩れて、雪の山に戻る
    function crumble(r, list) {
        if (list.length >= 3) puff(list[0].x, list[list.length - 2].y, 6, "#c75a46"); // マフラーの切れはし
        list.forEach(function (b) {
            if (b.dead) return;
            b.dead = true;
            if (b.x > -b.r && b.x < r.width + b.r) addSnow(clamp(b.x, 0, r.width), Math.PI * b.r * b.r, b.r * 1.8);
            puff(b.x, b.y, Math.round(b.r / 2) + 3, null);
        });
        balls = balls.filter(function (b) { return !b.dead; });
    }
    function hit(r, b) { // 動いている玉 b が、止まっている玉に当たったか
        for (var i = 0; i < balls.length; i++) {
            var o = balls[i];
            if (o === b || !o.rest || (held && held.ball === o)) continue;
            var dx = b.x - o.x, dy = b.y - o.y;
            if (Math.hypot(dx, dy) >= (b.r + o.r) * 0.85) continue;
            var speed = Math.hypot(b.vx, b.vy);
            if (speed > HARD) { crumble(r, stackOf(o).concat(b)); return true; }
            if (!b.rest && !o.above && dy < 0 && Math.abs(dx) < o.r * 0.85 && b.vy >= 0) { // 落ちてきた玉は、上に乗る
                var list = stackOf(o);
                if (list.length >= 3) { crumble(r, list.concat(b)); return true; } // 4段目は重すぎる
                b.under = o; o.above = b; b.off = clamp(dx, -o.r * 0.25, o.r * 0.25); b.rest = true; b.vx = b.vy = 0;
                puff(b.x, b.y + b.r * 0.6, 3, null);
                return true;
            }
            var side = dx >= 0 ? 1 : -1; // 横に当たったら、よける
            b.x = o.x + side * Math.max(Math.abs(dx), Math.sqrt(Math.max(0, Math.pow((b.r + o.r) * 0.85, 2) - dy * dy)));
            b.vx = side * Math.max(30, Math.abs(b.vx) * 0.3);
        }
        return false;
    }
    function moveBall(r, b, dt) {
        if (held && held.ball === b) return;
        if (b.under) { // 重ねた玉は、下の玉に付いていく
            b.x = b.under.x + b.off;
            b.y = b.under.y - (b.under.r + b.r) * 0.78;
            return;
        }
        if (!b.rest) {
            b.vy += G * dt;
            b.x += b.vx * dt;
            b.y += b.vy * dt;
            b.angle += b.vx * dt / b.r;
            if (hit(r, b)) return;
        } else if (b.vx) { // 転がる
            b.x += b.vx * dt;
            b.angle += b.vx * dt / b.r;
            b.vx *= Math.pow(0.04, dt);
            if (Math.abs(b.vx) < 6) b.vx = 0;
            if (hit(r, b)) return; // 転がってぶつかる
        }
        var s = support(r, b.x, b.r);
        if (s === null) { b.rest = false; return; }
        if (b.rest) {
            if (b.y < s - 4) b.rest = false; // 下の雪が無くなったら落ちる
            else b.y = s;
        } else if (b.y >= s && b.vy >= 0 && b.y - b.vy * dt <= s + b.r) {
            if (b.vy > SPLAT) { crumble(r, stackOf(b)); return; }
            if (b.vy > 250) puff(b.x, s + b.r, 4, null);
            b.y = s; b.vy = 0; b.vx *= 0.5; b.rest = true;
        }
    }

    // ----- 動き -----
    function flake(top) {
        return { x: rand(0, W), y: top ? rand(-40, -4) : rand(0, H), r: rand(0.6, 1.7), vy: rand(16, 42), phase: rand(0, 6.3) };
    }
    function update(dt, time) {
        var r = rect();
        if (r) {
            fitPile(r);
            if (!still.matches) for (var i = 0; i < pile.length; i++) if (pile[i] < DEPTH) pile[i] += Math.random() * 0.3 * dt; // 少しずつ、また積もる
            relax();
        }
        flakes.forEach(function (f, i) {
            var prev = f.y;
            f.y += f.vy * dt;
            f.x += Math.sin(time / 900 + f.phase) * 9 * dt;
            var bx = r ? f.x - r.left : -1;
            if (r && bx > 0 && bx < r.width) {
                var s = r.top + surface(r, bx);
                if (prev < s && f.y >= s) {
                    if (pile[column(bx)] < FALL_MAX) addSnow(bx, f.r * f.r * 5, 9);
                    flakes[i] = flake(true); return;
                }
            }
            if (f.y > H + 4) flakes[i] = flake(true);
        });
        if (r) {
            // 下の玉から順に動かす
            balls.slice().sort(function (a, b) { return b.y - a.y; }).forEach(function (b) { if (!b.dead) moveBall(r, b, dt); });
            balls = balls.filter(function (b) { return !b.dead && (held && held.ball === b || (r.top + b.y < H + 60 && r.left + b.x > -60 && r.left + b.x < W + 60)); });
        }
        bits = bits.filter(function (p) {
            p.vy += 700 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
            return (p.life -= dt) > 0;
        });
    }

    // ----- 描く -----
    function dot(x, y, rad, color) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill(); }
    function drawBall(x, y, b, light) {
        var g = ctx.createRadialGradient(x - b.r * 0.35, y - b.r * 0.4, b.r * 0.2, x, y, b.r * 1.15);
        g.addColorStop(0, "#ffffff"); g.addColorStop(0.65, "#eceef2"); g.addColorStop(1, "#cfd4dd");
        ctx.fillStyle = g;
        ctx.beginPath();
        for (var k = 0; k < 18; k++) { // 少しでこぼこの丸
            var a = k / 18 * Math.PI * 2, rr = b.r * (1 + 0.04 * Math.sin(k * 2.6 + b.seed) + 0.02 * Math.sin(k * 5.1));
            ctx[k ? "lineTo" : "moveTo"](x + Math.cos(a + b.angle) * rr, y + Math.sin(a + b.angle) * rr);
        }
        ctx.closePath(); ctx.fill();
        if (light) { ctx.lineWidth = 1; ctx.strokeStyle = "#93c5fd"; ctx.stroke(); }
    }
    // 2段: 顔と腕 / 3段: さらにマフラー
    function decorate(r, list) {
        var head = list[list.length - 1], body = list[list.length - 2];
        var hx = r.left + head.x, hy = r.top + head.y, bx = r.left + body.x, by = r.top + body.y, R = head.r;
        ctx.lineCap = "round"; ctx.strokeStyle = "#7c6a5c"; ctx.lineWidth = 2;
        [-1, 1].forEach(function (s) {
            var x0 = bx + s * body.r * 0.9, x1 = bx + s * (body.r + 11), y1 = by - 8;
            ctx.beginPath(); ctx.moveTo(x0, by - 1); ctx.lineTo(x1, y1);
            ctx.moveTo(x1 - s * 5, y1 + 3); ctx.lineTo(x1 - s * 3, y1 - 3); ctx.stroke();
        });
        dot(hx - R * 0.3, hy - R * 0.2, Math.max(1.1, R * 0.1), "#2b2f36");
        dot(hx + R * 0.3, hy - R * 0.2, Math.max(1.1, R * 0.1), "#2b2f36");
        ctx.fillStyle = "#d9734e"; ctx.beginPath();
        ctx.moveTo(hx - R * 0.05, hy); ctx.lineTo(hx + R * 0.75, hy + R * 0.16); ctx.lineTo(hx - R * 0.05, hy + R * 0.28); ctx.fill();
        if (list.length >= 3) {
            var ny = hy + R * 0.82;
            ctx.strokeStyle = "#c75a46"; ctx.lineWidth = Math.max(3, R * 0.34);
            ctx.beginPath(); ctx.moveTo(hx - R * 0.78, ny - 2); ctx.quadraticCurveTo(hx, ny + R * 0.3, hx + R * 0.78, ny - 2); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(hx + R * 0.4, ny + 1); ctx.lineTo(hx + R * 0.55, ny + R * 0.95); ctx.stroke();
        }
    }
    function draw() {
        var light = root.getAttribute("data-wkt-theme") === "light";
        var r = rect();
        ctx.clearRect(0, 0, W, H);
        ctx.globalAlpha = 0.6;
        flakes.forEach(function (f) { dot(f.x, f.y, f.r, light ? "#60a5fa" : "#e5e7eb"); });
        ctx.globalAlpha = 1;
        if (r) {
            var hb = headerBottom();
            ctx.save();
            ctx.beginPath(); ctx.rect(0, hb, W, Math.max(0, H - hb)); ctx.clip();
            // 積もった雪
            ctx.beginPath();
            for (var x = 2; x <= r.width - 2; x += STEP) ctx[x === 2 ? "moveTo" : "lineTo"](r.left + x, r.top + surface(r, x));
            ctx.lineTo(r.left + r.width - 2, r.top + surface(r, r.width - 2));
            for (var x2 = r.width - 2; x2 > 2; x2 -= STEP) ctx.lineTo(r.left + x2, r.top + edge(r, x2) + 2);
            ctx.lineTo(r.left + 2, r.top + edge(r, 2) + 2);
            ctx.closePath();
            ctx.fillStyle = light ? "#ffffff" : "#e9ebef"; ctx.fill();
            if (light) { ctx.lineWidth = 1; ctx.strokeStyle = "#93c5fd"; ctx.stroke(); }
            // 止まっている雪玉(下から順に)と、雪だるまの顔
            balls.forEach(function (b) {
                if (b.under || !b.rest || (held && held.ball === b)) return;
                var list = stackOf(b);
                list.forEach(function (o) { drawBall(r.left + o.x, r.top + o.y, o, light); });
                if (list.length >= 2) decorate(r, list);
            });
            ctx.restore();
            balls.forEach(function (b) { if (!bottomOf(b).rest || (held && held.ball === b)) drawBall(r.left + b.x, r.top + b.y, b, light); });
        }
        bits.forEach(function (p) { if (r) dot(r.left + p.x, r.top + p.y, p.r, p.color || (light ? "#93c5fd" : "#f3f4f6")); });
    }

    // ----- 動かす・止める -----
    function frame(time) {
        raf = requestAnimationFrame(frame);
        if (last && time - last < 15) return;
        var dt = last ? Math.min(0.035, (time - last) / 1000) : 0.016;
        last = time;
        update(dt, time);
        draw();
    }
    function resize() {
        var d = window.devicePixelRatio || 1;
        W = root.clientWidth; H = window.innerHeight;
        canvas.width = W * d; canvas.height = H * d;
        canvas.style.width = W + "px"; canvas.style.height = H + "px";
        ctx.setTransform(d, 0, 0, d, 0, 0);
    }
    function cursor(state) {
        root.classList.toggle("wkt-snow-grab", state === "grab");
        root.classList.toggle("wkt-snow-held", state === "held");
    }
    function release() { if (held) { held.ball.rest = false; held = null; } cursor(""); }
    function run() { // 積もった雪と雪玉は、隠している間も残る
        cancelAnimationFrame(raf);
        raf = 0; last = 0; release(); bits = [];
        var visible = on && !playing;
        canvas.style.display = visible ? "block" : "none";
        if (!visible) return;
        flakes = [];
        if (!still.matches) for (var i = 0; i < FLAKES; i++) flakes.push(flake(false));
        var r = rect();
        if (r) fitPile(r);
        draw();
        raf = requestAnimationFrame(frame);
    }

    // ----- つかんで、転がして、投げる -----
    // ボタン・リンク・入力欄などの上では、つかまない(元の操作を優先する)
    function grabbable(x, y, finger) {
        // 指では、すぐ下の検索欄を押した扱いになる(ブラウザの補正)ので、実際の位置にある要素で判断する
        var target = document.elementFromPoint(x, y);
        if (!raf || (target && target.closest && target.closest("a,button,input,select,textarea,label,video,[role=dialog],#settingsBackdrop"))) return null;
        var r = rect();
        if (!r || y < headerBottom()) return null;
        var bx = x - r.left, by = y - r.top, pad = finger ? 12 : 3;
        for (var i = balls.length - 1; i >= 0; i--) { // 上に乗った玉(後から作った玉)を先に
            var b = balls[i];
            if (Math.hypot(bx - b.x, by - b.y) <= b.r + pad) return { ball: b };
        }
        if (bx > 0 && bx < r.width && by < edge(r, bx) + 2 && by > surface(r, bx) - (finger ? 18 : 8) && pile[column(bx)] > 2) return { ball: null };
        return null;
    }
    // つかんだ玉を動かす。雪の上をなぞる間は、転がって大きくなる
    function carry(px, py) {
        var r = rect();
        if (!r) return;
        var b = held.ball, x = px - r.left, y = py - r.top;
        var rolling = x >= 0 && x <= r.width && y >= surface(r, x) - b.r - 4;
        if (rolling) {
            var from = clamp(b.x, 0, r.width);
            if (held.rolling && b.r < maxR()) {
                var lo = column(Math.min(from, x)), hi = column(Math.max(from, x)), area = 0;
                for (var c = lo; c <= hi; c++) area += takeSnow(c * STEP, 0); // 列を飛ばさずに取る
                grow(b, area);
            }
            b.angle += (x - b.x) / b.r;
            var s = support(r, x, b.r);
            b.x = x; b.y = s === null ? y : s;
        } else {
            b.x = x; b.y = y;
        }
        held.rolling = rolling;
    }
    function down(e) {
        if (held || e.button > 0) return;
        var got = grabbable(e.clientX, e.clientY, e.pointerType === "touch");
        if (!got) return;
        var r = rect(), b = got.ball;
        if (!b) { // 雪をすくって、新しい玉にする
            b = ball(e.clientX - r.left, e.clientY - r.top, 4);
            grow(b, takeSnow(b.x, 9));
            balls.push(b);
            if (balls.length > BALLS) { var old = balls[0]; detach(old); old.dead = true; balls.shift(); }
        } else {
            detach(b);
            balls.splice(balls.indexOf(b), 1); balls.push(b); // 手前に
        }
        b.vx = b.vy = 0;
        held = { ball: b, id: e.pointerId, rolling: false, path: [{ x: e.clientX, y: e.clientY, t: performance.now() }] };
        carry(e.clientX, e.clientY);
        cursor("held");
        e.preventDefault();
    }
    function move(e) {
        if (!held) {
            if (e.pointerType === "mouse") cursor(grabbable(e.clientX, e.clientY, false) ? "grab" : "");
            return;
        }
        if (e.pointerId !== held.id) return;
        var t = performance.now();
        held.path.push({ x: e.clientX, y: e.clientY, t: t });
        while (held.path.length > 2 && t - held.path[0].t > 90) held.path.shift();
        carry(e.clientX, e.clientY);
    }
    function up(e) {
        if (!held || e.pointerId !== held.id) return;
        var b = held.ball, a = held.path[0], z = held.path[held.path.length - 1], t = performance.now();
        var vx = 0, vy = 0;
        if (t - z.t < 80 && held.path.length > 1) { // 止めてから放したら、投げずに落とす
            var dt = Math.max(16, z.t - a.t) / 1000;
            vx = clamp((z.x - a.x) / dt, -1100, 1100); vy = clamp((z.y - a.y) / dt, -1100, 1100);
        }
        b.vx = vx;
        if (held.rolling) { b.vy = 0; b.rest = true; } else { b.vy = vy; b.rest = false; }
        held = null;
        cursor("");
    }
    // スマホで雪をつかんでいる間は、画面がスクロールしないようにする
    function touch(e) {
        var t = e.touches[0];
        if (held || (e.type === "touchstart" && t && grabbable(t.clientX, t.clientY, true))) e.preventDefault();
    }

    function button() {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "wkt-winter-btn";
        b.textContent = "❄️";
        b.setAttribute("aria-label", "雪の演出");
        b.paint = function () {
            b.setAttribute("aria-pressed", String(on));
            b.title = "雪の演出: " + (on ? "オン（押すとオフ）" : "オフ（押すとオン）");
        };
        b.addEventListener("click", function () {
            on = !on;
            try { if (on) localStorage.removeItem(KEY); else localStorage.setItem(KEY, season); } catch (e) { /* 保存できなくても、このページでは切り替わる */ }
            paintButtons();
            run();
        });
        b.paint();
        return b;
    }
    function paintButtons() { Array.prototype.forEach.call(document.querySelectorAll(".wkt-winter-btn"), function (b) { b.paint(); }); }

    // wkt-theme.js と wkt-xmas.js がボタンを入れたあと(このほうが後に読み込まれる)に、同じ場所へ足す
    function start() {
        canvas = document.createElement("canvas");
        canvas.className = "wkt-winter";
        canvas.setAttribute("aria-hidden", "true");
        ctx = canvas.getContext("2d");
        if (!ctx) return;
        box = document.querySelector("#searchForm.search-wrap #searchbox"); // ホームだけ
        document.body.appendChild(canvas);
        var slots = document.querySelectorAll("[data-wkt-theme-slot]");
        for (var j = 0; j < slots.length; j++) slots[j].appendChild(button());
        resize();
        run();
        window.addEventListener("resize", resize);
        window.addEventListener("load", function () { var r = rect(); if (r && raf) fitPile(r); });
        if (still.addEventListener) still.addEventListener("change", run);
        document.addEventListener("pointerdown", down, true);
        document.addEventListener("pointermove", move, true);
        document.addEventListener("pointerup", up, true);
        document.addEventListener("pointercancel", up, true);
        document.addEventListener("mousedown", function (e) { if (held) e.preventDefault(); }, true); // 文字が選択されないように
        document.addEventListener("touchstart", touch, { passive: false });
        document.addEventListener("touchmove", touch, { passive: false });
        // 動画の再生中は隠す
        ["playing", "pause", "ended", "emptied"].forEach(function (name) {
            document.addEventListener(name, function () {
                var v = Array.prototype.some.call(document.querySelectorAll("video"), function (el) { return !el.paused && !el.ended; });
                if (v !== playing) { playing = v; run(); }
            }, true);
        });
    }
    // 確認用(ブラウザのコンソールで見られる)
    window.wktWinter = {
        state: function () {
            var r = rect();
            return {
                on: on, running: !!raf, flakes: flakes.length, holding: held ? "ball" : null, rolling: !!(held && held.rolling),
                snow: pile.reduce(function (a, b) { return a + b; }, 0) * STEP, // 積もった雪の量 (px²)
                balls: r ? balls.map(function (b) { return { x: r.left + b.x, y: r.top + b.y, r: b.r, rest: b.rest, stack: stackOf(b).length }; }) : []
            };
        }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
