// ログイン画面を、実ブラウザ(Chromium)で確かめる(ver.1.8.6)。本物の server.js を起動して使う。
//   - 認証コードが違う → 「コードが違います」(日本語)/ English に切り替えると「Invalid code」。回数制限の前の動きは、いままでどおり
//   - まちがえすぎ(429)→ 「まちがいが多すぎます」。English に切り替えても同じ種類のまま(「Too many failed attempts」)。正しいコードでも入れない
//   - 設定が終わっていない(SESSION_SECRET なし = 503)→ 「まだ設定が終わっていません。…SESSION_SECRET…」(日本語・English)
//   - 正しいコードなら、いままでどおり入れる(エラーは出ない・Cookie が付く・/wkt へ進む)
// 使い方: node login-e2e.js [実行用フォルダ。既定 ../run (node_modules・playwright あり)]
"use strict";
const path = require("path"), assert = require("assert");
const RUN = path.resolve(process.argv[2] || "../run");
const { chromium } = require("playwright"); // 他のe2eテストと同じく、グローバルに入っている playwright を使う
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); console.log("  ✓", m); };
const MANAGED = ["LOGIN_PASSWORD", "SESSION_SECRET", "CHAT_ADMIN_PASSWORD", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN", "SITE_ID", "NETLIFY", "VERCEL", "AWS_LAMBDA_FUNCTION_NAME", "LAMBDA_TASK_ROOT", "LOGIN_MAX_FAILS", "LOGIN_FAIL_WINDOW_SEC"];
async function boot(env) {
  for (const k of MANAGED) delete process.env[k];
  Object.assign(process.env, env);
  for (const k of Object.keys(require.cache)) if (k.startsWith(RUN + path.sep) && !k.includes(path.sep + "node_modules" + path.sep)) delete require.cache[k];
  const ow = console.warn; console.warn = () => {};
  const app = require(path.join(RUN, "server.js"));
  console.warn = ow;
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  return { base: "http://127.0.0.1:" + srv.address().port, close: () => new Promise((r) => srv.close(r)) };
}
const JA = { error: "コードが違います。再確認してください。", tooMany: "まちがいが多すぎます。しばらく時間をおいてから、もう一度お試しください。", notReady: "このサイトは、まだ設定が終わっていません。設置した人は、環境変数 SESSION_SECRET を設定してください。" };
const EN = { error: "Invalid code. Please try again.", tooMany: "Too many failed attempts. Please wait a while and try again.", notReady: "This site is not set up yet. If you run this site, set the SESSION_SECRET environment variable." };

(async () => {
  const browser = await chromium.launch();
  try {
    const open = async (base) => { const ctx = await browser.newContext(); const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message)); await p.goto(base + "/login"); return { ctx, p, errs }; };
    const submit = async (p, code) => { await p.fill("#password", code); await p.click("#submitButton"); };
    const msg = async (p, text) => { await p.waitForFunction((t) => { const e = document.getElementById("errorMsg"); return e && !e.classList.contains("hidden") && e.textContent === t; }, text, { timeout: 8000 }); return true; };
    const hidden = (p) => p.evaluate(() => document.getElementById("errorMsg").classList.contains("hidden"));

    // ---- 回数制限(2回まで) ----
    let app = await boot({ SESSION_SECRET: "x".repeat(40), LOGIN_MAX_FAILS: "2" });
    let { ctx, p, errs } = await open(app.base);
    ok(await hidden(p), "最初は、エラーは出ていない");
    await submit(p, "bad1"); await msg(p, JA.error); ok(true, "まちがえたら、日本語で「コードが違います」");
    await p.click("text=English"); ok((await p.textContent("#errorMsg")) === EN.error, "English に切り替えると「Invalid code」(元の動きのまま)");
    await submit(p, "bad2"); await msg(p, EN.error); ok(true, "2回目のまちがいも、English の「Invalid code」");
    await submit(p, "bad3"); await msg(p, EN.tooMany); ok(true, "3回目は 429: English の「Too many failed attempts」");
    await p.click("text=English"); ok((await p.textContent("#errorMsg")) === JA.tooMany, "日本語に戻すと、同じ種類のまま「まちがいが多すぎます」");
    await submit(p, "wakame"); await msg(p, JA.tooMany); ok(true, "断っている間は、正しい認証コード(wakame)でも入れない(同じメッセージ)");
    ok(!(await ctx.cookies()).some((c) => /session|wkt/i.test(c.name)), "Cookie は発行されない");
    ok(p.url().endsWith("/login") && errs.length === 0, "ログイン画面のまま・JavaScriptエラーなし: " + errs.join("|"));
    await ctx.close(); await app.close();

    // ---- 設定未完了(SESSION_SECRET なし) ----
    app = await boot({});
    ({ ctx, p, errs } = await open(app.base));
    await submit(p, "wakame"); await msg(p, JA.notReady); ok(true, "SESSION_SECRET が無いと、日本語で「まだ設定が終わっていません。…SESSION_SECRET…」");
    await p.click("text=English"); ok((await p.textContent("#errorMsg")) === EN.notReady, "English では「This site is not set up yet…SESSION_SECRET」");
    ok(errs.length === 0, "JavaScriptエラーなし");
    await ctx.close(); await app.close();

    // ---- 正しい認証コード(いままでどおり) ----
    app = await boot({ SESSION_SECRET: "x".repeat(40) });
    ({ ctx, p, errs } = await open(app.base));
    await submit(p, "wakame");
    await p.waitForSelector("#touchIdFake:not(.hidden)", { timeout: 8000 });
    ok(await hidden(p), "正しいコードなら、エラーは出ない(「確認中」の表示になる)");
    ok((await ctx.cookies()).some((c) => c.httpOnly), "ログインの Cookie(HttpOnly)が付く");
    await p.waitForURL("**/wkt", { timeout: 10000 }); ok(true, "そのあと /wkt へ進む");
    await ctx.close(); await app.close();

    console.log("login-e2e OK " + n);
  } finally { await browser.close(); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
