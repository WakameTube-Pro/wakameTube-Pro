// 「通信の暗号化(HTTPS)」をかけた状態で、埋め込みが今までどおり使えるかを実ブラウザで確認する。
// 本物の server.js の手前に、TLSを終端するプロキシ(Render などの代わり。自己署名の証明書)を置き、
// 別サイト(localhost)のページの iframe に、このサイト(127.0.0.1)を埋め込んで、ログインして使う。
// 使い方: node https-embed-e2e.js [実行用ディレクトリ。既定 ../run]  (openssl と playwright が必要。外部通信なし)
"use strict";
const http = require("http"), https = require("https"), fs = require("fs"), path = require("path"), os = require("os");
const assert = require("assert"), { execFileSync } = require("child_process");
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); console.log("  ✓", m); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wkt-tls-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
  "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout", path.join(tmp, "k.pem"), "-out", path.join(tmp, "c.pem")], { stdio: "ignore" });
const tls = { key: fs.readFileSync(path.join(tmp, "k.pem")), cert: fs.readFileSync(path.join(tmp, "c.pem")) };

process.env.SESSION_SECRET = "x".repeat(40);
const stubPath = require.resolve(path.join(root, "server/chat/index.js"));
require.cache[stubPath] = { id: stubPath, filename: stubPath, loaded: true, exports: { get: () => ({ closed: "テスト" }) } };
const log = console.log; console.log = () => {}; console.error = () => {};
const app = require(path.join(root, "server.js"));
console.log = log;

const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(s.address().port)));
const servers = [];
const start = async (s) => { servers.push(s); return listen(s); };

(async () => {
  const appPort = await start(http.createServer(app));
  let securePort;
  const seen = []; // 端末 → サーバーに実際に届いたリクエスト
  const proxy = (proto) => (q, s) => {
    seen.push({ proto, method: q.method, url: q.url });
    const headers = { ...q.headers, "x-forwarded-proto": proto };
    // 本番では http と https のホスト名は同じ(ポートは省略)。テストではポートが別なので、https 側の名前にそろえる
    if (proto === "http") headers.host = "127.0.0.1:" + securePort;
    const up = http.request({ host: "127.0.0.1", port: appPort, method: q.method, path: q.url, headers }, (r) => { s.writeHead(r.statusCode, r.headers); r.pipe(s); });
    q.pipe(up);
  };
  securePort = await start(https.createServer(tls, proxy("https")));
  const plainPort = await start(http.createServer(proxy("http")));
  const SITE = "https://127.0.0.1:" + securePort, PLAIN = "http://127.0.0.1:" + plainPort;

  // 別サイト(埋め込む側のページ)と、埋め込みツールで読み込まれる側のページ
  const other = (q, s) => {
    s.setHeader("content-type", "text/html; charset=utf-8");
    const u = new URL(q.url, "https://x");
    if (u.pathname === "/inner") return s.end("<p id=inner>inner page</p>");
    s.end(`<!doctype html><p>parent</p><iframe id=f src="${u.searchParams.get("src")}" width=900 height=700></iframe>`);
  };
  const otherSecure = await start(https.createServer(tls, other));
  const otherPlain = await start(http.createServer(other));

  const browser = await chromium.launch();
  try {
    for (const [label, parent, src] of [
      ["https のページに埋め込む", "https://localhost:" + otherSecure, SITE + "/login"],
      ["http のページに、https のURLを埋め込む", "http://localhost:" + otherPlain, SITE + "/login"],
      ["http のページに、http のURLを埋め込む", "http://localhost:" + otherPlain, PLAIN + "/login"],
    ]) {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await ctx.newPage();
      seen.length = 0;
      await page.goto(parent + "/?src=" + encodeURIComponent(src));
      const frame = await (await page.waitForSelector("#f")).contentFrame();
      await frame.waitForSelector("#loginForm");
      ok(frame.url() === SITE + "/login", label + ": iframe の中は https のログイン画面になる");
      await frame.fill("#loginForm input", "wakame");
      await Promise.all([frame.waitForURL((u) => u.pathname.startsWith("/wkt")), frame.click("#loginForm button")]);
      await frame.waitForLoadState("domcontentloaded");
      ok(frame.url().startsWith(SITE + "/wkt"), label + ": iframe の中でログインでき、ホームへ進む");
      ok(seen.filter((r) => r.proto === "http").every((r) => r.method === "GET" && r.url === "/login"),
        label + ": http で届いたのは、最初の転送前の GET だけ(認証コードや Cookie は http で送られない)");
      const res = await frame.goto(SITE + "/tools/emb?id=ume");
      ok(res.status() === 200, label + ": 移動してもログインが保たれる");
      await ctx.close();
    }

    // サイトの中の埋め込みツール(他のページをこのサイトに埋め込む)
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    await page.route("**/js/tailwindcss.js", (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
    await page.goto(SITE + "/login");
    await page.fill("#loginForm input", "wakame");
    await Promise.all([page.waitForURL("**/wkt**"), page.click("#loginForm button")]);
    for (const [label, url] of [
      ["https のページ", "https://localhost:" + otherSecure + "/inner"],
    ]) {
      await page.goto(SITE + "/tools/tool/umekomi");
      await page.fill("#urlInput", url);
      await page.click("#loadButton");
      await page.frameLocator("#siteFrame").locator("#inner").waitFor();
      ok(true, "埋め込みツール: " + label + "を埋め込める");
    }

    // ページの中の http:// の読み込みは、ブラウザが https:// に直して送る
    const asked = [];
    await page.route("**/*upgrade-check*", (r) => { asked.push(r.request().url()); r.fulfill({ status: 204, body: "" }); });
    await page.evaluate(() => { new Image().src = "http://example.test/upgrade-check.png"; return fetch("http://example.test/upgrade-check.json").catch(() => {}); });
    await page.waitForTimeout(800);
    ok(asked.length === 2 && asked.every((u) => u.startsWith("https://")), "ページ内の http:// の画像・fetch は https:// で送られる");
    await ctx.close();
  } finally {
    await browser.close();
    servers.forEach((s) => { s.closeAllConnections && s.closeAllConnections(); s.close(); });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  log("https-embed e2e OK " + n);
  process.exit(0);
})().catch((e) => { log("NG:", (e && e.stack) || e); process.exit(1); });
