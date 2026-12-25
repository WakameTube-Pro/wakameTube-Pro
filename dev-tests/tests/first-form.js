// 最初の1回だけのアンケート(/form)を、本物の server.js と実ブラウザで確認する。外部通信なし。
// 使い方: node first-form.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); process.stdout.write("  ✓ " + m + "\n"); };

delete process.env.FIRST_FORM;
process.env.SESSION_SECRET = "x".repeat(40);
const chat = require.resolve(path.join(root, "server/chat/index.js"));
require.cache[chat] = { id: chat, filename: chat, loaded: true, exports: { get: () => ({ closed: "test" }) } };
const out = console.log; console.log = console.error = console.warn = () => {};
require(path.join(root, "server/youtube.js")).getClient = async () => ({});
const app = require(path.join(root, "server.js"));
const token = require(path.join(root, "server/auth.js")).createSessionToken();
const FORM_ID = "DQSIkWdsW0yxEjajBLZtrQAAAAAAAAAAAAO__sB66LpUQVY1Nk5FNjBHNUtZRk43STk5TlkzU0owVy4u";

(async () => {
  const srv = app.listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch();
  const person = async (login = true) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
    await ctx.route((u) => u.hostname !== "127.0.0.1", (r) => r.fulfill({ body: "" }));
    if (login) await ctx.addCookies([{ name: "wkt_session", value: token, url: base }]);
    return ctx;
  };

  const ctx = await person();
  const page = await ctx.newPage();
  await page.goto(`${base}/`);
  ok(page.url() === `${base}/form?next=%2F`, "最初に開くと、アンケートの画面になる");
  ok((await page.locator("iframe").getAttribute("src")).includes(`id=${FORM_ID}&embed=true`), "指定のフォームが埋め込まれている");
  const box = await page.locator("iframe").boundingBox();
  ok(box.width === 390 && box.height > 600, `スマホの画面いっぱいに広がる (${box.width}×${box.height})`);
  await page.locator("#formNext").click();
  await page.waitForURL(`${base}/wkt`);
  ok(true, "「サイトへ進む」で、開こうとしていたページへ行ける");
  await page.goto(`${base}/wkt`);
  ok(page.url() === `${base}/wkt`, "2回目からは出ない");
  const c = (await ctx.cookies()).find((x) => x.name === "wkt_form1");
  ok(c && c.httpOnly && c.expires > Date.now() / 1000 + 390 * 86400, "見たことは、約400日の Cookie で覚える");

  const other = await person(), p2 = await other.newPage();
  await p2.goto(`${base}/blog/b/wkthelp?x=1`);
  ok(p2.url() === `${base}/form?next=${encodeURIComponent("/blog/b/wkthelp?x=1")}`, "別の人(別のブラウザ)には出る。どのページからでも、行き先を覚える");

  const guest = await person(false), p3 = await guest.newPage();
  await p3.goto(`${base}/form`);
  ok(p3.url() === `${base}/login`, "ログイン前は、ログイン画面になる");
  await p3.goto(`${base}/login`);
  ok(p3.url() === `${base}/login`, "ログイン画面は、アンケートへ飛ばさない");

  // fetch は sec-fetch-* を勝手に書き換えるので、http で送る
  const get = (url, headers = {}) => new Promise((res, rej) => {
    require("http").get(base + url, { headers: { cookie: `wkt_session=${token}`, accept: "text/html", ...headers } }, (r) => {
      let body = ""; r.setEncoding("utf8"); r.on("data", (d) => (body += d)); r.on("end", () => res({ status: r.statusCode, location: r.headers.location || null, body }));
    }).on("error", rej);
  });
  ok((await get("/blog", { "sec-fetch-mode": "cors" })).status === 200, "画面内の通信(fetch)は、そのまま通す");
  ok((await get("/wkt/back/search", { "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" })).location === null, "ページの中の枠には出さない");
  ok((await get("/wkt", { "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" })).location === "/form?next=%2Fwkt", "iframe に入れて開いた場合(about:blank)も出る");
  for (const bad of ["https://example.com/", "//example.com", "/\\example.com", "/..//example.com", "javascript:alert(1)", "/form"]) {
    const html = (await get(`/form?next=${encodeURIComponent(bad)}`)).body;
    ok(html.includes('id="formNext" href="/wkt"'), `行き先 ${bad} は、サイトの外にしない`);
  }
  process.env.FIRST_FORM = "off";
  ok((await get("/wkt", { "sec-fetch-mode": "navigate" })).location === null, "FIRST_FORM=off なら自動で出さない");

  await browser.close(); srv.close();
  console.log = out; console.log("first-form OK " + n);
  process.exit(0);
})().catch((e) => { process.stderr.write("NG: " + e.stack + "\n"); process.exit(1); });
