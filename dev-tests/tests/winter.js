// 冬の演出 (public/js/wkt-winter.js。積もる雪・雪玉・雪だるま) を、本物の server.js と実ブラウザで確認する。外部通信なし。
// 使い方: node winter.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), fs = require("fs"), assert = require("assert");
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); process.stdout.write("  ✓ " + m + "\n"); };

process.env.FIRST_FORM = "off";
process.env.SESSION_SECRET = "x".repeat(40);
const chat = require.resolve(path.join(root, "server/chat/index.js"));
require.cache[chat] = { id: chat, filename: chat, loaded: true, exports: { get: () => ({ closed: "test" }) } };
const out = console.log; console.log = console.error = console.warn = () => {};
require(path.join(root, "server/youtube.js")).getClient = async () => ({});
const app = require(path.join(root, "server.js"));
const token = require(path.join(root, "server/auth.js")).createSessionToken();

(async () => {
  const srv = app.listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, timezoneId: "Asia/Tokyo" });
  // アクセスカウンターは、実物に近い大きさの仮画像にする(止めると代替テキストが出て、幅が変わる)
  const counter = '<svg xmlns="http://www.w3.org/2000/svg" width="126" height="40"></svg>';
  await ctx.route((u) => u.hostname !== "127.0.0.1", (r) => r.fulfill(r.request().url().includes("getloli") ? { contentType: "image/svg+xml", body: counter } : { body: "" }));
  await ctx.route("**/winter-test.webm", (r) => r.fulfill({ body: fs.readFileSync(path.join(__dirname, "fx/good.webm")), contentType: "video/webm" }));
  await ctx.addCookies([{ name: "wkt_session", value: token, url: base }]);
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(e.stack || e.message));
  const open = async (date, url = "/wkt", p = page) => { await p.clock.setSystemTime(new Date(date)); await p.goto(base + url); await p.clock.runFor(500); };
  await page.clock.install({ time: new Date("2026-11-30T12:00:00+09:00") });
  const st = (p = page) => p.evaluate(() => window.wktWinter ? window.wktWinter.state() : null);
  const btn = page.getByRole("button", { name: "雪の演出" });

  for (const d of ["2026-11-30T23:00:00+09:00", "2027-03-01T00:01:00+09:00", "2027-07-01T12:00:00+09:00"]) {
    await open(d);
    ok((await st()) === null && (await btn.count()) === 0, `期間の外(${d.slice(0, 10)})は、雪もボタンも出ない`);
  }
  for (const d of ["2026-12-01T00:01:00+09:00", "2027-01-15T12:00:00+09:00", "2027-02-28T23:00:00+09:00", "2028-02-29T12:00:00+09:00"]) {
    await open(d);
    const s = await st();
    ok(s.on && s.running && s.flakes > 0 && s.balls.length === 0 && s.snow > 3000 && (await btn.count()) === 1, `${d.slice(0, 10)}: 最初からオン(降る雪・積雪・❄ボタン。雪だるまは、まだ無い)`);
  }
  await open("2027-01-15T12:00:00+09:00");
  await btn.click();
  let s = await st();
  ok(!s.on && !s.running && (await page.locator(".wkt-winter").isHidden()), "❄でオフ");
  ok((await btn.getAttribute("aria-pressed")) === "false", "ボタンの状態がオフになる");
  await open("2027-02-10T12:00:00+09:00");
  ok(!(await st()).on && (await btn.count()) === 1, "年をまたいでも、同じ冬の間はオフのまま");
  await open("2027-12-10T12:00:00+09:00");
  ok((await st()).on, "次の冬は、またオンから始まる");
  await page.evaluate(() => localStorage.setItem("wktXmasOff", "2027"));
  await open("2027-12-10T12:00:00+09:00");
  ok((await st()).on, "🎄をオフにしていても、雪は別の設定でオンのまま");
  await page.evaluate(() => localStorage.removeItem("wktWinterOff"));

  // 雪玉を作る(マウス)
  await page.setViewportSize({ width: 900, height: 700 });
  await open("2027-01-15T12:00:00+09:00");
  const box = await page.locator("#searchbox").boundingBox();
  const drop = async (x, y) => { await page.mouse.move(x, y, { steps: 6 }); await page.clock.runFor(200); await page.mouse.up(); await page.clock.runFor(2000); };
  // 雪の上を from → to となぞって、玉を作る(放していない状態で返る)
  const make = async (from, to) => { await page.mouse.move(box.x + from, box.y - 4); await page.mouse.down(); await page.mouse.move(box.x + to, box.y + 10, { steps: 30 }); await page.clock.runFor(50); };
  const snow0 = (await st()).snow;
  await page.mouse.move(box.x + 40, box.y - 4);
  ok(await page.evaluate(() => document.documentElement.classList.contains("wkt-snow-grab")), "積もった雪の上では、手の形のカーソル");
  await page.mouse.down();
  s = await st();
  const small = s.balls[0].r;
  ok(s.holding === "ball" && s.balls.length === 1 && s.snow < snow0, "雪をつかむと、小さい玉になる(積雪が減る)");
  await page.mouse.move(box.x + 260, box.y + 30, { steps: 30 });
  s = await st();
  ok(s.rolling && s.balls[0].r > small * 1.8 && s.balls[0].y < box.y, "雪の上を転がすと大きくなる(指が下にあっても、玉は雪の上)");
  const sx = box.x + box.width * 0.72;
  await drop(sx, box.y - 60);
  s = await st();
  ok(s.balls.length === 1 && s.balls[0].rest && Math.abs(s.balls[0].x - sx) < 5 && s.balls[0].y < box.y, "放すと落ちて、雪の上に止まる");
  const top = async () => (await st()).balls.slice().sort((a, b) => a.y - b.y)[0];
  await make(290, 430);
  let t = await top();
  await page.mouse.move(sx, box.y - 150, { steps: 6 });
  await drop(sx, box.y - 100);
  s = await st();
  ok(s.balls.length === 2 && s.balls.every((b) => b.rest && b.stack === 2), "玉の上に放すと、2段の雪だるまになる");
  await page.screenshot({ path: "/tmp/winter-2.png" });
  await page.clock.runFor(60000); // かき取った所に、また積もるまで待つ
  await make(60, 190);
  t = await top();
  await drop(sx, t.y - 70);
  s = await st();
  ok(s.balls.length === 3 && s.balls.every((b) => b.stack === 3), "3段まで重ねられる");
  await page.screenshot({ path: "/tmp/winter-3.png" });

  // 頭をつかむと、下は残る
  t = await top();
  await page.mouse.move(t.x, t.y);
  await page.mouse.down();
  await drop(box.x + 100, box.y - 60);
  s = await st();
  ok(s.balls.length === 3 && s.balls.filter((b) => b.stack === 2).length === 2 && s.balls.filter((b) => b.stack === 1).length === 1, "頭をつかんで外せる(下の2段は残る)");
  // もう一度乗せて、4段目を乗せると崩れる
  t = (await st()).balls.find((b) => b.stack === 1);
  await page.mouse.move(t.x, t.y);
  await page.mouse.down();
  await page.mouse.move(sx, box.y - 160, { steps: 6 });
  t = (await st()).balls.filter((b) => b.stack === 2).sort((a, b) => a.y - b.y)[0];
  await drop(sx, t.y - 60);
  ok((await top()).stack === 3, "頭を戻せる");
  await page.clock.runFor(60000); // また積もるまで待つ
  ok((await st()).snow > 3000, "雪は、時間がたつとまた積もる");
  await make(300, 400);
  t = await top();
  await page.mouse.move(sx, box.y - 200, { steps: 6 });
  t = (await st()).balls.filter((b) => b.stack === 3).sort((a, b) => a.y - b.y)[0];
  const before = (await st()).snow;
  await drop(sx, t.y - 50);
  s = await st();
  ok(s.balls.length === 0 && s.snow > before + 1000, "4段目を乗せると崩れて、雪の山に戻る");

  // 強くぶつけると崩れる(空中を投げる / 雪の上を勢いよく転がす)
  for (const [how, height] of [["投げる", 0], ["転がす", 1]]) {
    await open("2027-01-15T12:00:00+09:00");
    await make(40, 180);
    await drop(sx, box.y - 60);
    const target = (await st()).balls[0];
    await page.clock.runFor(60000);
    await make(230, 320);
    const y = height ? target.y : target.y - 6;
    await page.mouse.move(sx - (height ? 200 : 180), height ? y : y - 16, { steps: 6 });
    await page.clock.runFor(150);
    await page.mouse.move(sx - (height ? 80 : 60), height ? y : y - 16, { steps: 2 });
    await page.mouse.up();
    await page.clock.runFor(1500);
    ok((await st()).balls.length === 0, `雪玉を勢いよく${how}と、ぶつかって崩れる`);
  }

  // 外へ落ちた玉は消える。検索欄は今までどおり
  await page.clock.runFor(60000);
  await make(80, 160);
  await drop(box.x - 70, box.y - 60);
  ok((await st()).balls.length === 0, "検索欄の外へ落ちた玉は、消える");
  await page.mouse.click(box.x + 40, box.y + box.height / 2);
  ok(await page.evaluate(() => document.activeElement.id === "searchbox"), "検索欄は、今までどおり押せる");

  // 固定ヘッダーより上は、つかまない
  await page.setViewportSize({ width: 390, height: 500 });
  await page.evaluate(() => scrollTo(0, document.getElementById("searchbox").getBoundingClientRect().top - 20));
  await page.clock.runFor(200);
  const hid = await page.locator("#searchbox").boundingBox();
  await page.mouse.move(hid.x + hid.width / 2, hid.y - 3);
  await page.mouse.down();
  ok((await st()).holding === null, "ヘッダーに隠れた雪は、つかめない");
  await page.mouse.up();
  await page.evaluate(() => scrollTo(0, 0));

  // ヘッダーの幅(🎄と⛄が並ぶ時期と、⛄だけの時期)
  for (const d of ["2027-12-10T12:00:00+09:00", "2027-01-15T12:00:00+09:00"]) {
    await open(d);
    for (const w of [320, 360, 390, 400, 412]) {
      await page.setViewportSize({ width: w, height: 780 });
      ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".wkt-hdr-right button")].every((b) => b.getBoundingClientRect().right <= innerWidth)), `${d.slice(0, 10)} 幅${w}px: ヘッダーのボタンがはみ出さない`);
    }
  }

  // ほかの画面・動画の再生中
  await open("2027-01-15T12:00:00+09:00", "/blog/b/wkthelp");
  s = await st();
  ok(s.running && s.flakes > 0 && s.snow === 0, "ホーム以外は、降る雪だけ");
  await page.evaluate(async () => { const v = document.createElement("video"); v.muted = true; v.src = "/winter-test.webm"; v.id = "wv"; document.body.appendChild(v); await v.play(); });
  await page.waitForFunction(() => !window.wktWinter.state().running);
  ok(await page.locator(".wkt-winter").isHidden(), "動画の再生中は隠す");
  await page.evaluate(() => document.getElementById("wv").pause());
  await page.waitForFunction(() => window.wktWinter.state().running);
  ok(true, "止めると、また出る");

  // スマホ(指で投げる。画面はスクロールしない)
  const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, timezoneId: "Asia/Tokyo" });
  await phone.route((u) => u.hostname !== "127.0.0.1", (r) => r.fulfill({ body: "" }));
  await phone.addCookies([{ name: "wkt_session", value: token, url: base }]);
  const p2 = await phone.newPage(); p2.on("pageerror", (e) => errors.push(e.stack || e.message));
  await p2.clock.install({ time: new Date("2027-01-15T12:00:00+09:00") });
  await p2.goto(base + "/wkt"); await p2.clock.runFor(500);
  const b2 = await p2.locator("#searchbox").boundingBox();
  const cdp = await phone.newCDPSession(p2);
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  await touch("touchStart", b2.x + b2.width / 2, b2.y - 3);
  ok((await st(p2)).holding === "ball", "指でも雪をつかめる");
  for (let i = 1; i <= 6; i++) await touch("touchMove", b2.x + b2.width / 2, b2.y - 3 - i * 20);
  ok((await st(p2)).holding === "ball" && (await p2.evaluate(() => scrollY)) === 0, "つかんでいる間は、画面がスクロールしない");
  await touch("touchEnd");
  ok((await st(p2)).holding === null, "指を離すと放す");

  // 動きを減らす設定
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open("2027-01-15T12:00:00+09:00");
  s = await st();
  ok(s.running && s.flakes === 0 && s.snow > 0, "動きを減らす設定では、雪を降らせない(積もった雪はある)");
  const rb = await page.locator("#searchbox").boundingBox();
  await page.mouse.move(rb.x + rb.width / 2, rb.y - 3);
  await page.mouse.down();
  ok((await st()).holding === "ball", "自分でつかむことはできる");
  await page.mouse.up();
  ok(!errors.some((e) => e.includes("wkt-winter")), "冬の演出で script エラーが出ていない");

  await browser.close(); srv.close();
  console.log = out; console.log("winter OK " + n);
  process.exit(0);
})().catch((e) => { process.stderr.write("NG: " + e.stack + "\n"); process.exit(1); });
