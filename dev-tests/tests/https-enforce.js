// server.js の「通信の暗号化」(X-Forwarded-Proto を見てのHTTPS転送・HSTS・upgrade-insecure-requests)の確認。
// 本物の server.js を、外部(YouTube等)やログイン確認を偽物にして丸ごと起動する。
// 使い方: node https-enforce.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), assert = require("assert");
const root = path.resolve(process.argv[2] || "../run");
let n = 0; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); }; const ok = (c, m) => { n++; assert.ok(c, m); };

process.env.SESSION_SECRET = "x".repeat(40); // ログイン済みの状態を作るため(このテストの中だけ)
function stub(rel, exports) { const p = require.resolve(path.join(root, rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports }; }
stub("server/chat/index.js", { get: () => ({ closed: "テスト環境のため" }) });

const auth = require(path.join(root, "server", "auth.js"));
const sessionCookie = "wkt_session=" + auth.createSessionToken();

const log = console.log; console.log = () => {};
const appPath = require.resolve(path.join(root, "server.js"));
delete require.cache[appPath];
const app = require(appPath);
console.log = log;

(async () => {
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = "http://127.0.0.1:" + srv.address().port;
  // fetch() は sec-fetch-mode を自分で上書きするので、指定どおりのヘッダーを送れる http.request を使う
  const req = (p, opt = {}) => new Promise((resolve, reject) => {
    const q = require("http").request(base + p, { method: opt.method || "GET", headers: opt.headers || {} }, (res) => {
      res.resume();
      res.on("end", () => resolve({ status: res.statusCode, headers: { get: (k) => [].concat(res.headers[k] || []).join(", ") || null } }));
    });
    q.on("error", reject); q.end();
  });
  const hostHdr = "127.0.0.1:" + srv.address().port; // fetch()はHostヘッダーを上書きできないため、実際のhostで確かめる
  const page = (p, opt) => req(p, { ...opt, headers: { accept: "text/html", ...(opt && opt.headers) } });
  try {
    // 1. ヘッダーが無い(ローカルでの動作確認・他の自動テストと同じ状況): 何もしない。今までどおり動く
    let r = await req("/login");
    eq(r.status, 200, "x-forwarded-protoが無いときは素のhttpのまま普通に応答"); ok(!r.headers.get("strict-transport-security"), "HSTSも付けない");
    r = await page("/");
    eq(r.status, 302, "未ログインで / を開くと /login へ(今までどおり)"); eq(r.headers.get("location"), "/login", "飛び先");

    // 2. プロキシが「実際はhttp」と伝えてきたとき: httpsへ308で転送する
    r = await req("/login", { headers: { "x-forwarded-proto": "http" } });
    eq(r.status, 308, "http申告のときは308"); eq(r.headers.get("location"), `https://${hostHdr}/login`, "https://+同じhost+同じpathに");
    r = await req("/login?x=1", { headers: { "x-forwarded-proto": "http" } });
    eq(r.headers.get("location"), `https://${hostHdr}/login?x=1`, "クエリ文字列も保つ");

    // 3. POST(ログイン・ログアウト)も、方式とデータを保ったまま転送できる(308)
    // (/logout はログイン必須なので、ログイン済み(Cookieあり)の状態で確かめる)
    r = await req("/logout", { method: "POST", headers: { "x-forwarded-proto": "http", cookie: sessionCookie } });
    eq(r.status, 308, "ログイン済みのPOSTでも308"); eq(r.headers.get("location"), `https://${hostHdr}/logout`, "logoutの転送先");

    // 4. プロキシが「https」と伝えてきたとき(＝本物のHTTPS接続): 転送せず、HSTSを付ける
    r = await req("/login", { headers: { "x-forwarded-proto": "https" } });
    eq(r.status, 200, "https申告なら転送しない"); eq(r.headers.get("strict-transport-security"), "max-age=15552000; includeSubDomains", "HSTSを付ける");
    r = await req("/logout", { method: "POST", headers: { "x-forwarded-proto": "https", cookie: sessionCookie } });
    eq(r.headers.get("strict-transport-security"), "max-age=15552000; includeSubDomains", "他のページ(ログイン済みのPOSTなど)でもHSTS");

    // 5. 未ログインで保護ページ・APIを http で開いたときも、まず https へ(ver.1.8.7 から。以前は http のまま 302 / 401 を返していた)
    for (const p of ["/", "/wkt/trend", "/tools/emb?id=ume"]) {
      r = await page(p, { headers: { "x-forwarded-proto": "http" } });
      eq(r.status, 308, "未ログインの " + p + " も308"); eq(r.headers.get("location"), `https://${hostHdr}${p}`, "行き先");
    }
    r = await req("/wkt/suggest?keyword=a", { headers: { "x-forwarded-proto": "http" } });
    eq(r.status, 308, "画面内の通信(API)も、http なら 401 ではなく308");
    r = await req("/login", { method: "POST", headers: { "x-forwarded-proto": "http", "sec-fetch-site": "cross-site" } });
    eq(r.status, 308, "別サイトからの送信も、http なら先に308");

    // 6. public配下の静的ファイルも https だけ(ver.1.8.7 から)
    for (const p of ["/js/wkt-prefs.js", "/js/tube.js", "/css/page.css", "/robots.txt", "/favicon.ico"]) {
      r = await req(p, { headers: { "x-forwarded-proto": "http" } });
      eq(r.status, 308, "http の静的ファイル " + p + " は308"); eq(r.headers.get("location"), `https://${hostHdr}${p}`, "行き先");
    }
    r = await req("/js/wkt-prefs.js");
    eq(r.status, 200, "ヘッダーが無いとき(ローカル)は、静的ファイルは今までどおり200");

    // 7. https の応答には、静的ファイル・401・403・404 も含めて HSTS と upgrade-insecure-requests が付く。
    //    埋め込み(iframe)を禁止するヘッダー(X-Frame-Options / frame-ancestors)は、どこにも付けない
    const https_ = { "x-forwarded-proto": "https" };
    const cases = [
      ["静的ファイル", "/js/tube.js", {}, 200],
      ["ログイン画面", "/login", {}, 200],
      ["別サイトの iframe に埋め込まれたログイン画面", "/login", { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" }, 200],
      ["別サイトの iframe で開いた保護ページ(403にしない)", "/wkt/trend", { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" }, 302],
      ["未ログインのAPI(401)", "/wkt/suggest?keyword=a", {}, 401],
      ["別サイトからの呼び出し(403)", "/wkt/suggest?keyword=a", { "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors" }, 403],
      ["ログイン済みの埋め込みツール", "/tools/tool/umekomi", { cookie: sessionCookie }, 200],
      ["存在しないページ(404)", "/no-such-page", { cookie: sessionCookie }, 404],
    ];
    for (const [label, p, headers, status] of cases) {
      r = await req(p, { headers: { ...https_, ...headers } });
      eq(r.status, status, label);
      eq(r.headers.get("strict-transport-security"), "max-age=15552000; includeSubDomains", label + " の HSTS");
      eq(r.headers.get("content-security-policy"), "upgrade-insecure-requests", label + " の CSP");
      ok(!r.headers.get("x-frame-options"), label + ": X-Frame-Options は付けない");
      r = await req(p, { headers });
      ok(!r.headers.get("strict-transport-security") && !r.headers.get("content-security-policy"), label + ": ローカル(素のhttp)では付けない");
    }

    // 8. 取得ページ表示(/tools/html/get)は、全体の指定を消さずに sandbox を足す
    const axios = require(require.resolve("axios", { paths: [root] }));
    const realGet = axios.get; axios.get = async () => ({ data: "<p>x</p>" });
    r = await req("/tools/html/get/" + encodeURIComponent("https://example.com/"), { headers: { ...https_, cookie: sessionCookie } });
    axios.get = realGet;
    const csp = r.headers.get("content-security-policy") || "";
    eq(r.status, 200, "取得ページ表示");
    ok(/(^|, )upgrade-insecure-requests(,|$)/.test(csp), "upgrade-insecure-requests が残る: " + csp);
    ok(/sandbox allow-scripts/.test(csp) && !/allow-same-origin/.test(csp), "sandbox も効く: " + csp);

    // 9. Netlify の関数(serverless-http)を通しても同じ
    const handler = require(require.resolve("serverless-http", { paths: [root] }))(app);
    const call = (p, proto) => handler({ httpMethod: "GET", path: p, headers: { host: "site.example", "x-forwarded-proto": proto }, queryStringParameters: null, body: null, requestContext: {} }, {});
    let res = await call("/login", "http");
    eq(res.statusCode, 308, "Netlify: http は308"); eq(res.headers.location, "https://site.example/login", "Netlify: 行き先");
    res = await call("/login", "https");
    eq(res.statusCode, 200, "Netlify: https は200"); ok(res.headers["strict-transport-security"] && res.headers["content-security-policy"] === "upgrade-insecure-requests", "Netlify: HSTS と CSP");
  } finally { srv.close(); }
  log("https-enforce OK " + n);
  process.exit(0);
})().catch((e) => { log("NG:", e && e.stack || e); process.exit(1); });
