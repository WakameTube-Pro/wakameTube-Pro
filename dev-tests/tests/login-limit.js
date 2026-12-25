// ログインの回数制限(ver.1.8.6)の確認。
//   1) server/login-limit.js … 偽の時計で、回数・時間の窓・回線ごとの別カウント・成功でリセット・記憶する回線数の上限・環境変数
//   2) 本物の server.js を起動して、POST /login … まちがえた回数で 429(Retry-After つき)・正しい認証コードでも断る・
//      回線ごとに別々・成功でリセット・設定未完了(SESSION_SECRET なし)は 503 のまま・別サイトからの送信は数えない
//   3) ログイン画面(views/home/login.ejs)に、429・503 用のメッセージがある
// 使い方: node login-limit.js [ソースのパス。既定 ../src] [実行用フォルダ。既定 ../run (node_modules あり)]
"use strict";
const path = require("path"), assert = require("assert"), fs = require("fs");
const SRC = path.resolve(process.argv[2] || "../src");
const RUN = path.resolve(process.argv[3] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); }; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };
const { createLoginLimiter, fromEnv } = require(path.join(SRC, "server/login-limit.js"));

// ---- 1) 部品 ----
let clock = 1_000_000;
const lim = createLoginLimiter({ max: 3, windowMs: 1000, maxKeys: 5, now: () => clock });
eq(lim.check("a"), { blocked: false }, "最初は受け付ける");
lim.fail("a"); lim.fail("a");
eq(lim.check("a"), { blocked: false }, "2回まちがえた(max 3)ではまだ受け付ける");
eq(lim.fail("a"), 3, "3回目のまちがい: 回数を返す");
let c = lim.check("a");
ok(c.blocked === true && c.retryAfterSec === 1, "max に達したら断る(あと何秒かも返す): " + JSON.stringify(c));
eq(lim.check("b"), { blocked: false }, "別の回線は、別々に数える");
clock += 400; c = lim.check("a");
ok(c.blocked && c.retryAfterSec === 1, "400ms後もまだ断る(残りは0.6秒 → 切り上げて1秒)");
clock += 601;
eq(lim.check("a"), { blocked: false }, "window(1000ms)が終わったら、また受け付ける");
lim.fail("a");
eq(lim.fail("a"), 2, "終わったあとは、数え直し(前の回数を引きずらない)");
// window は「最初のまちがい」から始まり、まちがえるたびに延びない
clock = 5_000_000; const l2 = createLoginLimiter({ max: 2, windowMs: 1000, now: () => clock });
l2.fail("x"); clock += 900; l2.fail("x");
ok(l2.check("x").blocked, "2回目で max に達する");
clock += 101;
eq(l2.check("x"), { blocked: false }, "window は最初のまちがいから数える(2回目のまちがいで延びない)");
// 成功でリセット
const l3 = createLoginLimiter({ max: 3, windowMs: 1000, now: () => clock });
l3.fail("y"); l3.fail("y"); l3.success("y");
l3.fail("y"); l3.fail("y");
eq(l3.check("y"), { blocked: false }, "成功したら 0 に戻る(そのあと2回まちがえても、まだ断らない)");
// 記憶する回線数の上限
const l4 = createLoginLimiter({ max: 3, windowMs: 60_000, maxKeys: 5, now: () => clock });
for (let k = 0; k < 50; k++) l4.fail("ip-" + k);
ok(l4.size() <= 5, "記憶する回線の数に上限がある(メモリが増え続けない): " + l4.size());
ok(!l4.check("ip-49").blocked && l4.size() <= 5, "新しい回線も、数えられる");
// 環境変数
let f = fromEnv({});
ok(f.max === 30 && f.windowMs === 600_000, "環境変数なし: 既定は 30 回 / 600 秒");
f = fromEnv({ LOGIN_MAX_FAILS: "5", LOGIN_FAIL_WINDOW_SEC: "60" });
ok(f.max === 5 && f.windowMs === 60_000, "LOGIN_MAX_FAILS=5 / LOGIN_FAIL_WINDOW_SEC=60");
for (const bad of ["0", "-3", "abc", "10abc", "1.5", "", " ", "1e3"]) { f = fromEnv({ LOGIN_MAX_FAILS: bad, LOGIN_FAIL_WINDOW_SEC: bad }); ok(f.max === 30 && f.windowMs === 600_000, "正しくない値は既定に戻す: " + JSON.stringify(bad)); }
f = fromEnv({ LOGIN_MAX_FAILS: " 7 " }); ok(f.max === 7, "前後の空白は取る");

// ---- 2) 本物の server.js ----
const MANAGED = ["LOGIN_PASSWORD", "SESSION_SECRET", "CHAT_ADMIN_PASSWORD", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN", "SITE_ID", "NETLIFY", "VERCEL", "AWS_LAMBDA_FUNCTION_NAME", "LAMBDA_TASK_ROOT", "LOGIN_MAX_FAILS", "LOGIN_FAIL_WINDOW_SEC", "MINECRAFT_SOURCE"];
async function boot(env) {
  for (const k of MANAGED) delete process.env[k];
  Object.assign(process.env, env);
  for (const k of Object.keys(require.cache)) if (k.startsWith(RUN + path.sep) && !k.includes(path.sep + "node_modules" + path.sep)) delete require.cache[k];
  const origWarn = console.warn; console.warn = () => {};
  const app = require(path.join(RUN, "server.js"));
  console.warn = origWarn;
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = "http://127.0.0.1:" + srv.address().port;
  const login = (password, headers) => fetch(base + "/login", { method: "POST", headers: Object.assign({ "content-type": "application/x-www-form-urlencoded" }, headers || {}), body: "password=" + encodeURIComponent(password) });
  return { login, close: () => new Promise((r) => srv.close(r)) };
}
const SECRET = { SESSION_SECRET: "x".repeat(40) };
(async () => {
  let app = await boot(Object.assign({ LOGIN_MAX_FAILS: "3" }, SECRET));
  const ip1 = { "x-forwarded-for": "203.0.113.1" }, ip2 = { "x-forwarded-for": "203.0.113.2" };
  for (let k = 1; k <= 3; k++) { const r = await app.login("wrong" + k, ip1); eq(r.status, 401, "まちがい " + k + " 回目は 401"); }
  let r = await app.login("wrong4", ip1);
  const body = await r.json();
  ok(r.status === 429 && body.error === "too many attempts" && Number.isInteger(body.retryAfterSec) && body.retryAfterSec > 0 && body.retryAfterSec <= 600, "max(3回)まちがえたあとは 429: " + JSON.stringify(body));
  ok(r.headers.get("retry-after") === String(body.retryAfterSec), "Retry-After ヘッダーが付く(JSON の retryAfterSec と同じ)");
  ok(r.headers.get("cache-control") === "no-store", "429 も no-store");
  r = await app.login("wakame", ip1);
  ok(r.status === 429 && !(r.headers.getSetCookie() || []).length, "断っている間は、正しい認証コード(wakame)でも 429 で、Cookie も出さない");
  r = await app.login("wakame", ip2);
  ok(r.status === 200 && (r.headers.getSetCookie() || []).some((x) => x.startsWith("wkt_session") || x.includes("HttpOnly")), "別の回線(IP)は影響を受けない(正しい認証コードで入れる)");
  r = await app.login("nope", ip2); eq(r.status, 401, "別の回線のまちがいは、別に数える");
  await app.close();

  // 成功でリセット
  app = await boot(Object.assign({ LOGIN_MAX_FAILS: "3" }, SECRET));
  await app.login("a", ip1); await app.login("b", ip1);
  r = await app.login("wakame", ip1); eq(r.status, 200, "2回まちがえたあと、正しい認証コードで入れる");
  await app.login("c", ip1); await app.login("d", ip1);
  r = await app.login("e", ip1); eq(r.status, 401, "成功のあとは数え直し(2+1 回の合計では断らない。3回目のまちがいまでは 401)");
  r = await app.login("f", ip1); eq(r.status, 429, "数え直したあとの max(3回)に達したら、また断る");
  // 別サイトからの送信は、数えない(他人に回数を使い切らせられない)
  const cs = await app.login("x", Object.assign({ "sec-fetch-site": "cross-site" }, ip2));
  eq(cs.status, 403, "別サイトからの送信は 403");
  for (let k = 0; k < 5; k++) await app.login("x", Object.assign({ "sec-fetch-site": "cross-site" }, ip2));
  r = await app.login("wakame", ip2); eq(r.status, 200, "別サイトからの送信は、回数に数えない(そのあとも、その回線で入れる)");
  await app.close();

  // 既定の回数(30)
  app = await boot(SECRET);
  for (let k = 0; k < 30; k++) { const x = await app.login("bad" + k, ip1); if (x.status !== 401) throw new Error("30回までは 401 のはず: " + k + " → " + x.status); }
  r = await app.login("bad31", ip1); eq(r.status, 429, "既定: 30回まちがえたあと(31回目)は 429");
  await app.close();

  // 設定未完了
  app = await boot({});
  r = await app.login("wakame", ip1); eq(r.status, 503, "SESSION_SECRET が無いときは、いままでどおり 503");
  for (let k = 0; k < 40; k++) await app.login("bad", ip1);
  r = await app.login("wakame", ip1); eq(r.status, 503, "設定未完了は、何度試しても 503(429 にはならない)");
  await app.close();

  // ---- 3) ログイン画面のメッセージ ----
  const view = fs.readFileSync(path.join(SRC, "views/home/login.ejs"), "utf8");
  ok(view.includes('tooMany: "まちがいが多すぎます。しばらく時間をおいてから、もう一度お試しください。"') && view.includes('tooMany: "Too many failed attempts. Please wait a while and try again."'), "ログイン画面: 429 のメッセージが、日本語・英語の両方にある");
  ok(view.includes("環境変数 SESSION_SECRET を設定してください。") && view.includes("set the SESSION_SECRET environment variable."), "ログイン画面: 503(設定未完了)のメッセージが、日本語・英語の両方にある");
  ok(view.includes('error: "コードが違います。再確認してください。"') && view.includes('error: "Invalid code. Please try again."'), "ログイン画面: 認証コードが違うときの、元のメッセージ(日本語・英語)も残っている");
  ok(view.includes('status === 429 ? "tooMany" : status === 503 ? "notReady" : "error"') && view.includes("lang[currentLang][errorKey]"), "ログイン画面: ステータスで種類を選び、いまの言語のメッセージを出す(言語を切り替えても、同じ種類のまま)");
  console.log("login-limit OK " + n);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
