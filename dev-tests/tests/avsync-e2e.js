// 映像と音声(別々のファイル)が、ずれずに再生されることの確認(実ブラウザ)。
// 本物の server.js の動画ページで、映像だけ・音声だけのファイルを同時に再生し、
// 「音声の位置 - 映像の位置」(ずれ)を測る。止まる・遠くへ移動・速さを変える・わざとずらす、を起こしても、ずれが収まること。
//   ・動画と音声は ffmpeg で作る(tests の外の一時フォルダ。2回目からは作り直さない)。ffmpeg が無いときは、このテストは飛ばす
//   ・配信は、このテストの中のサーバー(読み込みを止められる)。外部通信なし
// 使い方: node avsync-e2e.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http"), assert = require("assert");
const { execFileSync } = require("child_process");
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] || "../run");
const NEW = fs.existsSync(path.join(root, "public/js/wkt-avsync.js")); // 修正前のコードに当てて比べるときは、新しい部分の検査を飛ばす
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); process.stdout.write("  ✓ " + m + "\n"); };

// ---------- 動画・音声を作る ----------
const dir = path.join(os.tmpdir(), "wkt-avsync-media");
const F = { video: path.join(dir, "v.webm"), audio: path.join(dir, "a.webm"), combined: path.join(dir, "c.webm") };
try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch (e) { process.stdout.write("ffmpeg が無いので、avsync-e2e は飛ばします\n"); process.exit(0); }
if (!Object.values(F).every((f) => fs.existsSync(f))) {
  fs.mkdirSync(dir, { recursive: true });
  const ff = (...a) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...a], { stdio: "inherit" });
  ff("-f", "lavfi", "-i", "testsrc2=size=160x90:rate=10", "-t", "300", "-an", "-c:v", "libvpx", "-b:v", "100k", "-g", "10", F.video);
  ff("-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "300", "-c:a", "libopus", "-b:a", "48k", F.audio);
  ff("-i", F.video, "-i", F.audio, "-c", "copy", F.combined);
}

// ---------- 配信サーバー(Range に対応。止める・遅くする ができる) ----------
const gate = { video: null, audio: null }; // Promise を入れると、解けるまで配信が止まる(通信が途切れた状態)
const WINDOW = 256 * 1024; // 1回の応答で配る最大の量。実際の配信のように、必要になったところから読み込ませる(全部を一度に読み込ませない)
function serve(key, file) {
  const buf = fs.readFileSync(file);
  return async (q, s) => {
    let a = 0, b = buf.length - 1, code = 200;
    const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || "");
    if (m) { a = +m[1]; if (m[2]) b = Math.min(+m[2], buf.length - 1); code = 206; }
    b = Math.min(b, a + WINDOW - 1);
    if (code === 200 && b < buf.length - 1) code = 206;
    const h = { "Content-Type": "video/webm", "Accept-Ranges": "bytes", "Content-Length": b - a + 1 };
    if (code === 206) h["Content-Range"] = `bytes ${a}-${b}/${buf.length}`;
    s.writeHead(code, h);
    let closed = false; q.on("close", () => { closed = true; });
    for (let p = a; p <= b && !closed; p += 16384) {
      while (gate[key] && !closed) await gate[key];   // 通信が途切れている間は、ここで止まる
      if (closed) break;
      s.write(buf.slice(p, Math.min(p + 16384, b + 1)));
      await new Promise((r) => setTimeout(r, 5));
    }
    if (!closed) s.end();
  };
}

// ---------- サイト本体(YouTube などの取得は偽物) ----------
process.env.SESSION_SECRET = "x".repeat(40);
const chat = require.resolve(path.join(root, "server/chat/index.js"));
require.cache[chat] = { id: chat, filename: chat, loaded: true, exports: { get: () => ({ closed: "test" }) } };
const out = console.log; console.log = console.error = console.warn = () => {};
const axios = require(require.resolve("axios", { paths: [root] }));
axios.get = async () => { throw new Error("offline"); };
const wk = require(path.join(root, "server/wakame.js")), yt = require(path.join(root, "server/youtube.js"));
let URLS, withCombined = false;
wk.getYouTube = async () => ({
  streamUrls: [{ url: URLS.video, name: "360p", container: "webm" }].concat(withCombined ? [{ url: URLS.combined, name: "360p", container: "統合" }] : []),
  audioUrls: [{ url: URLS.audio, name: "48k", container: "webm" }],
});
yt.infoGet = async () => ({ primary_info: { title: { text: "同期テスト" } }, secondary_info: { owner: { author: { id: "UCabcdefghij", name: "ch", thumbnails: [{ url: "/n.png" }] } } }, watch_next_feed: [] });
const app = require(path.join(root, "server.js"));
const token = require(path.join(root, "server/auth.js")).createSessionToken();

// ページの中で、ずれ(音声 - 映像)を測る。ms の間、20ミリ秒ごと
const MEASURE = (ms) => new Promise((resolve) => {
  const v = document.getElementById("video"), a = document.getElementById("audio"), d = [];
  const t0 = performance.now();
  const id = setInterval(() => {
    d.push({ t: performance.now() - t0, drift: a.currentTime - v.currentTime, ap: a.paused, vp: v.paused, vt: v.currentTime });
    if (performance.now() - t0 >= ms) { clearInterval(id); resolve(d); }
  }, 20);
});
const abs = (xs) => xs.map(Math.abs).sort((x, y) => x - y);
const median = (xs) => abs(xs)[Math.floor(xs.length / 2)];
const p95 = (xs) => abs(xs)[Math.floor(xs.length * 0.95)];
const f3 = (x) => x.toFixed(3);

(async () => {
  const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(s.address().port)));
  const vs = http.createServer(serve("video", F.video)), as = http.createServer(serve("audio", F.audio)), cs = http.createServer(serve("video", F.combined));
  URLS = { video: `http://127.0.0.1:${await listen(vs)}/v.webm`, audio: `http://127.0.0.1:${await listen(as)}/a.webm`, combined: `http://127.0.0.1:${await listen(cs)}/c.webm` };
  const srv = http.createServer(app);
  const base = "http://127.0.0.1:" + (await listen(srv));
  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const jq = fs.existsSync("/usr/share/javascript/jquery/jquery.min.js") ? fs.readFileSync("/usr/share/javascript/jquery/jquery.min.js", "utf8") : "";
  const open = async (id, audioToo = true) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addCookies([{ name: "wkt_session", value: token, url: base }]);
    await ctx.addInitScript(() => { try { localStorage.setItem("tutorialCompleted", "true"); localStorage.setItem("wktPlayerPrefs", "{}"); } catch (e) { /* 保存できなければ何もしない */ } });
    await ctx.route((u) => !u.href.startsWith("http://127.0.0.1"), (r) => {
      const u = r.request().url();
      if (jq && /jquery-3[^/]*\.js$/.test(u)) return r.fulfill({ status: 200, contentType: "text/javascript", body: jq });
      if (/jquery-ui\.js$/.test(u)) return r.fulfill({ status: 200, contentType: "text/javascript", body: "jQuery.fn.autocomplete=function(){return this};jQuery.fn.draggable=function(){return this};" });
      return r.fulfill({ status: 204, body: "" });
    });
    await ctx.route("**/wkt/back/vi/**", (r) => r.fulfill({ status: 204, body: "" }));
    const page = await ctx.newPage();
    await page.goto(`${base}/wkt/watch/${id}`);
    await page.waitForFunction((audioToo) => { const v = document.getElementById("video"), a = document.getElementById("audio"); return v && a && v.readyState >= 3 && (!audioToo || (a.getAttribute("src") && a.readyState >= 3)); }, audioToo, { timeout: 30000 });
    return { ctx, page };
  };
  const release = (key) => { const g = gate[key]; gate[key] = null; if (g && g.resolve) g.resolve(); };
  const hold = (key) => { let res; const p = new Promise((r) => { res = r; }); p.resolve = res; gate[key] = p; };

  try {
    // ============ 映像だけ + 音声だけ ============
    let { ctx, page } = await open("AAAAAAAAAAA");
    await page.evaluate(() => document.getElementById("video").play());
    await page.waitForFunction(() => document.getElementById("video").currentTime > 1.5 && document.getElementById("audio").currentTime > 0.5, null, { timeout: 15000 });
    ok(await page.evaluate(() => !document.getElementById("audio").paused), "映像を再生すると、音声も再生される");
    await page.waitForTimeout(1500);
    let d = (await page.evaluate(MEASURE, 3000)).map((x) => x.drift);
    ok(median(d) < 0.05 && p95(d) < 0.12, `再生中のずれは小さい (中央値 ${f3(median(d))}秒 / 95%点 ${f3(p95(d))}秒)`);

    // わざとずらす: 音声が先 0.15秒 → 位置は飛ばさず、速さで追いつく
    const before = NEW ? await page.evaluate(() => window.wktAvSync.stats.hardSeeks) : 0;
    await page.evaluate(() => { document.getElementById("audio").currentTime += 0.15; });
    let s = await page.evaluate(MEASURE, 4500);
    const settle = (arr, lim) => { const i = arr.findIndex((x, k) => arr.slice(k).every((y) => Math.abs(y.drift) < lim)); return i < 0 ? Infinity : arr[i].t / 1000; };
    ok(settle(s, 0.05) < 3.5, `音声が0.15秒先に進んでも、${f3(settle(s, 0.05))}秒で 0.05秒以内に収まる`);
    if (NEW) ok((await page.evaluate(() => window.wktAvSync.stats.hardSeeks)) === before, "小さいずれは、音を飛ばさずに(速さを変えて)直す");

    // 大きくずらす: 音声が0.7秒遅れ → 位置を合わせ直す
    await page.evaluate(() => { document.getElementById("audio").currentTime -= 0.7; });
    s = await page.evaluate(MEASURE, 3500);
    ok(settle(s, 0.08) < 2.5, `音声が0.7秒遅れても、${f3(settle(s, 0.08))}秒で 0.08秒以内に収まる`);

    // 再生速度
    await page.evaluate(() => { document.getElementById("video").playbackRate = 1.5; });
    await page.waitForTimeout(1500);
    s = await page.evaluate(MEASURE, 4000);
    d = s.map((x) => x.drift);
    ok(median(d) < 0.06 && p95(d) < 0.15, `1.5倍速でも、ずれは小さい (中央値 ${f3(median(d))}秒 / 95%点 ${f3(p95(d))}秒)`);
    ok(await page.evaluate(() => Math.abs(document.getElementById("audio").playbackRate - 1.5) < 0.2), "音声の速さも、映像に合わせて変わっている");
    await page.evaluate(() => { document.getElementById("video").playbackRate = 1; });

    // 一時停止 → 再開
    await page.evaluate(() => document.getElementById("video").pause());
    await page.waitForTimeout(600);
    ok(await page.evaluate(() => document.getElementById("audio").paused), "映像を止めると、音声も止まる");
    await page.evaluate(() => document.getElementById("video").play());
    await page.waitForTimeout(1500);
    s = await page.evaluate(MEASURE, 2500);
    ok(p95(s.map((x) => x.drift)) < 0.12, "止めてから再開しても、ずれない");

    // 遠くへ移動(まだ読み込んでいない場所)。移動先を読み込めない間(通信が途切れた状態)
    hold("video");
    await page.evaluate(() => { document.getElementById("video").currentTime = 250; });
    await page.waitForTimeout(1800);
    const during = await page.evaluate(() => { const a = document.getElementById("audio"), v = document.getElementById("video"); return { ap: a.paused, vt: v.currentTime, at: a.currentTime, vready: v.readyState }; });
    ok(during.vready < 3, "(準備) 映像が読み込み待ちになっている");
    ok(NEW ? during.ap : true, NEW ? "映像が読み込み待ちの間、音声は止まっている(音声だけ先へ進まない)" : "(旧) スキップ");
    release("video");
    await page.waitForFunction(() => document.getElementById("video").readyState >= 3 && !document.getElementById("video").paused && document.getElementById("video").currentTime > 250.5, null, { timeout: 20000 });
    s = await page.evaluate(MEASURE, 5000);
    ok(settle(s, 0.1) < 3, `映像の読み込み待ちが終わったあと、${f3(settle(s, 0.1))}秒で 0.1秒以内に合う`);
    ok(await page.evaluate(() => !document.getElementById("audio").paused), "音声も再開している");

    // 音声だけが読み込み待ち(映像は止めない)
    hold("audio");
    await page.evaluate(() => { document.getElementById("video").currentTime = 120; });
    await page.waitForTimeout(2500);
    const vt1 = await page.evaluate(() => document.getElementById("video").currentTime);
    await page.waitForTimeout(1200);
    const vt2 = await page.evaluate(() => ({ t: document.getElementById("video").currentTime, p: document.getElementById("video").paused }));
    ok(!vt2.p && vt2.t > vt1 + 0.8, "音声が読み込み待ちでも、映像は止まらずに進む");
    release("audio");
    await page.waitForFunction(() => document.getElementById("audio").readyState >= 3, null, { timeout: 20000 });
    s = await page.evaluate(MEASURE, 6000);
    ok(settle(s, 0.1) < 4, `音声の読み込み待ちが終わったあと、${f3(settle(s, 0.1))}秒で 0.1秒以内に合う`);

    // 画面が裏に回って戻る
    await page.evaluate(() => { const a = document.getElementById("audio"); a.currentTime += 0.5; });
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    s = await page.evaluate(MEASURE, 3000);
    ok(settle(s, 0.1) < 2.5, "画面に戻ったときも、ずれを直す");
    await ctx.close();

    // ============ 統合の案内(合わせ直しが続くとき) ============
    if (NEW) {
      withCombined = true;
      ({ ctx, page } = await open("BBBBBBBBBBB", false));
      // 統合がある動画: 初期は統合(音声は別に鳴らさない)。映像だけに切り替えて、音声を別に鳴らす
      ok(await page.evaluate(() => !document.getElementById("audio").getAttribute("src")), "統合があるときは、初期は統合(音声は別に鳴らさない)");
      await page.evaluate((u) => { const $ = window.jQuery; $("#qualitySelect").val(u).trigger("change"); }, URLS.video);
      await page.waitForFunction(() => { const v = document.getElementById("video"), a = document.getElementById("audio"); return a.getAttribute("src") && v.readyState >= 3 && a.readyState >= 3 && !v.paused; }, null, { timeout: 20000 });
      await page.waitForTimeout(1200);
      ok((await page.locator("#avsyncBanner").count()) === 0, "ふだんは案内を出さない");
      for (let i = 0; i < 3; i++) { await page.evaluate(() => { document.getElementById("audio").currentTime -= 1.5; }); await page.waitForTimeout(1500); } // 読み込み済みの場所へ戻す(通信の待ちは起きない)
      await page.locator("#avsyncBanner").waitFor({ timeout: 8000 });
      ok(/統合/.test(await page.locator("#avsyncBanner").innerText()), "合わせ直しが続くと、統合に切り替える案内が出る");
      await page.locator("#avsyncBanner button", { hasText: "統合に切り替える" }).click();
      await page.waitForFunction((u) => document.getElementById("video").currentSrc === u || document.getElementById("videoSrc").getAttribute("src") === u, URLS.combined, { timeout: 10000 });
      ok(await page.evaluate(() => !document.getElementById("audio").getAttribute("src")), "切り替えると、別の音声は止まり、統合の1つのファイルになる(ずれない)");
      ok((await page.locator("#avsyncBanner").count()) === 0, "案内は消える");
      await ctx.close();
      withCombined = false;
    }
  } finally { await browser.close(); [vs, as, cs, srv].forEach((x) => { x.closeAllConnections && x.closeAllConnections(); x.close(); }); }
  out("avsync e2e OK " + n);
  process.exit(0);
})().catch((e) => { out("NG:", (e && e.message) || e); process.exit(1); });
