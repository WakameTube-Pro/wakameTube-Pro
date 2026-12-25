// チャット: 本物の Express + EJS で、ページ・API・閉じる条件・障害時の振る舞い・IPの扱いを確かめる。
// 使い方: node chat-live.js <npm install 済みの実行用ディレクトリ>
const path = require("path"), assert = require("assert");
const { createFakeUpstash } = require("./fake-upstash.js");
const root = path.resolve(process.argv[2] || "../run");
console.error = () => {};
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); }; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };

const BASE_ENV = { SESSION_SECRET: "x".repeat(40) }; // LOGIN_PASSWORD は指定しない(既定の "wakame" でログインする)
const MANAGED = ["LOGIN_PASSWORD", "SESSION_SECRET", "CHAT_ADMIN_PASSWORD", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN", "SITE_ID", "NETLIFY", "VERCEL", "AWS_LAMBDA_FUNCTION_NAME", "LAMBDA_TASK_ROOT"];

// アプリを、指定の環境変数で読み込み直して起動する
async function boot(env) {
  for (const k of MANAGED) delete process.env[k];
  Object.assign(process.env, BASE_ENV, env);
  for (const k of Object.keys(require.cache)) if (k.startsWith(root + path.sep) && !k.includes(path.sep + "node_modules" + path.sep)) delete require.cache[k];
  const app = require(path.join(root, "server.js"));
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = "http://127.0.0.1:" + srv.address().port;
  const login = await fetch(base + "/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=wakame" });
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const call = async (method, p, { body, token, headers = {}, raw, anon } = {}) => {
    const h = { ...(anon ? {} : { cookie }), ...headers };
    if (token) h.authorization = "Bearer " + token;
    if (body !== undefined) h["content-type"] = "application/json";
    const r = await fetch(base + p, { method, headers: h, body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined, redirect: "manual" });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, headers: r.headers, text, json };
  };
  return { app, srv, base, call, close: () => new Promise((r) => srv.close(r)) };
}

(async () => {
  const fake = await createFakeUpstash();
  const UP = { UPSTASH_REDIS_REST_URL: fake.url, UPSTASH_REDIS_REST_TOKEN: fake.token };

  // ===== 閉じる条件 =====
  {
    const s = await boot({});
    const page = await s.call("GET", "/chat");
    ok(page.status === 200 && page.text.includes('data-closed="no-admin"') && page.text.includes("CHAT_ADMIN_PASSWORD"), "管理人のパスワードが無い → 準備中(設置者向けの案内つき)");
    const api = await s.call("POST", "/chat/api/join", { body: { name: "たろう", agree: true } });
    eq([api.status, api.json.code, api.json.reason], [503, "closed", "no-admin"], "閉じているとき API は 503 closed");
    const home = await s.call("GET", "/wkt");
    ok(!/href="\/chat"/.test((await s.call("GET", "/")).text + home.text), "閉じているとき、ホームにカードは出ない");
    await s.close();
  }
  {
    const s = await boot({ CHAT_ADMIN_PASSWORD: "short" });
    eq((await s.call("GET", "/chat")).text.includes('data-closed="no-admin"'), true, "管理人のパスワードが短い(8文字未満) → 閉じたまま");
    await s.close();
  }
  {
    const s = await boot({ CHAT_ADMIN_PASSWORD: "admin-pass-1", SITE_ID: "abc" }); // Netlify の関数の実行中を想定(Upstash なし)
    const page = await s.call("GET", "/chat");
    ok(page.text.includes('data-closed="needs-store"') && page.text.includes("UPSTASH_REDIS_REST_URL"), "サーバーレスで保存先なし → 閉じたまま(Upstash の案内つき)");
    eq((await s.call("POST", "/chat/api/join", { body: { name: "たろう", agree: true } })).json.code, "closed", "API も閉じている");
    await s.close();
  }
  {
    // 常時動くサーバー(サーバーレスの環境変数なし)なら、保存先なしでもメモリで開く
    const s = await boot({ CHAT_ADMIN_PASSWORD: "admin-pass-1" });
    ok((await s.call("GET", "/chat")).text.includes('data-closed=""'), "常時サーバー + 保存先なし → メモリで開く");
    const j = await s.call("POST", "/chat/api/join", { body: { name: "たろう", agree: true } });
    ok(j.status === 200 && j.json.ok, "メモリでも入室できる: " + j.status + " " + j.text.slice(0, 200));
    await s.close();
  }

  // ===== 開いている(Netlify を想定 + Upstash) =====
  fake.db.clear();
  const s = await boot({ CHAT_ADMIN_PASSWORD: "admin-pass-1", SITE_ID: "abc", ...UP });
  const { call } = s;
  const page = await call("GET", "/chat");
  ok(page.status === 200 && page.text.includes('data-closed=""') && page.text.includes("ルールを読んで、守ります"), "ページが開く");
  eq(page.headers.get("cache-control"), "no-store", "ページは no-store");
  ok((await call("GET", "/chat/admin")).text.includes("管理人のログイン"), "管理ページが開く");
  ok(/href="\/chat"/.test((await call("GET", "/wkt")).text) || /href="\/chat"/.test((await call("GET", "/")).text), "開いているとき、ホームにカードが出る");

  // サイトのログインの内側
  const anonPage = await call("GET", "/chat", { anon: true, headers: { accept: "text/html" } });
  eq([anonPage.status, anonPage.headers.get("location")], [302, "/login"], "未ログインはログイン画面へ");
  const anonApi = await call("POST", "/chat/api/join", { anon: true, body: { name: "たろう", agree: true } });
  ok(anonApi.status !== 200 && !(anonApi.json && anonApi.json.token), "未ログインでは API も使えない: " + anonApi.status);

  // 入室 → 読み書き
  const join = await call("POST", "/chat/api/join", { body: { name: "たろう", agree: true } });
  ok(join.status === 200 && join.json.ok && /^c1\./.test(join.json.token) && /^[0-9a-f]{4}$/.test(join.json.tag), "入室できる");
  eq(join.headers.get("cache-control"), "no-store", "API は no-store");
  const T = join.json.token;
  const poll = await call("GET", "/chat/api/poll?room=main&after=0", { token: T });
  ok(poll.status === 200 && poll.json.ok && Array.isArray(poll.json.msgs), "poll できる");
  const send1 = await call("POST", "/chat/api/send", { token: T, body: { room: "main", text: "こんにちは" } });
  ok(send1.status === 200 && send1.json.ok, "送れる: " + send1.text.slice(0, 80));
  const poll2 = await call("GET", "/chat/api/poll?room=main&after=0", { token: T });
  eq(poll2.json.msgs.map((m) => [m.n, m.x]), [["たろう", "こんにちは"]], "読める");
  eq(await (async () => (await call("POST", "/chat/api/send", { token: T, body: { room: "main", text: "https://example.com" } })).json.code)(), "url", "URL は止まる");
  eq((await call("POST", "/chat/api/join", { body: { name: "管理人", agree: true } })).json.code, "name-reserved", "なりすまし名は止まる");

  // 形式が不正な入力
  const bad = await call("POST", "/chat/api/send", { token: T, raw: "{not json", headers: { "content-type": "application/json" } });
  eq([bad.status, bad.json && bad.json.code], [400, "bad-request"], "壊れた JSON は 400(JSONで返る)");
  const big = await call("POST", "/chat/api/send", { token: T, raw: JSON.stringify({ text: "あ".repeat(20000) }), headers: { "content-type": "application/json" } });
  eq([big.status, big.json && big.json.code], [413, "bad-request"], "大きすぎる本体は 413(JSONで返る)");
  const wrongType = await call("POST", "/chat/api/join", { raw: "name=x&agree=true", headers: { "content-type": "application/x-www-form-urlencoded" } });
  eq(wrongType.status, 400, "JSON でない本体は名前が空として断る: " + wrongType.status);
  eq((await call("GET", "/chat/api/nope")).json.code, "not-found", "ないAPIは JSON の 404");
  eq((await call("GET", "/chat/api/poll?room=main&after=0")).json.code, "need-join", "トークンなしは need-join(401)");
  eq((await call("GET", "/chat/api/poll?room[]=a&after[]=1", { token: T })).status, 404, "配列の room は ない部屋として断る");
  eq((await call("POST", "/chat/api/send", { token: T, body: { room: "main", text: { $ne: 1 } } })).json.code, "long", "文字列でない text は断る");
  eq((await call("POST", "/chat/api/report", { token: T, body: { room: "main", id: "1; DROP" } })).json.code, "bad-id", "不正な id は断る");

  // 別サイトからの勝手な呼び出しは、サイトの門番が止める(Cookie を使わない設計でも二重に守る)
  const cross = await call("POST", "/chat/api/send", { token: T, body: { room: "main", text: "x" }, headers: { "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" } });
  eq(cross.status, 403, "別サイトからの fetch は 403");

  // 管理 API は管理人のトークンだけ
  eq((await call("GET", "/chat/api/admin/state?room=main", { token: T })).json.code, "admin-auth", "利用者のトークンでは管理できない");
  eq((await call("POST", "/chat/api/admin/login", { body: { password: "ちがう" } })).json.code, "admin-bad", "管理人のパスワードがちがう");
  const al = await call("POST", "/chat/api/admin/login", { body: { password: "admin-pass-1" } });
  ok(al.status === 200 && /^a1\./.test(al.json.token), "管理人ログイン");
  const AT = al.json.token;
  const st = await call("GET", "/chat/api/admin/state?room=main", { token: AT });
  ok(st.json.ok && st.json.messages[0].uk && st.json.messages[0].x === "こんにちは", "管理画面のデータ(端末キーつき)");
  const cfgRes = await call("POST", "/chat/api/admin/config", { token: AT, body: { room: "main", patch: { notice: "テスト", slow: 5 } } });
  ok(cfgRes.json.ok && cfgRes.json.cfg.notice === "テスト", "設定を保存できる");
  eq((await call("GET", "/chat/api/poll?room=main&after=0", { token: T })).json.cfg.notice, "テスト", "利用者に反映される(数秒以内のキャッシュ後)");

  // ===== IP の扱い(Netlify ではプラットフォームのヘッダを使う) =====
  fake.db.clear();
  const jn = (ip, h = {}) => call("POST", "/chat/api/join", { body: { name: "ゲスト", agree: true }, headers: ip ? { "x-nf-client-connection-ip": ip, ...h } : h });
  await jn("203.0.113.1"); await jn("203.0.113.1"); await jn("203.0.113.2");
  const buckets = [...fake.db.entries()].filter(([k]) => k.startsWith("wkc:nd:")).map(([k, e]) => Number(e.v)).sort();
  eq(buckets, [1, 2], "Netlify のヘッダごとに回線を数える(2つの回線: 2台と1台)");
  ok(![...fake.db.keys()].some((k) => k.includes("203.0.113")), "保存先に IP が残らない");

  // ===== 保存先の障害 =====
  fake.failNext(1, 500);
  const down = await call("GET", "/chat/api/poll?room=main&after=0", { token: T });
  eq([down.status, down.json.code], [503, "store"], "保存先が落ちていたら 503");
  ok(/混み合っています/.test(down.json.message) && !/500|Upstash|127\.0\.0\.1|test-token|stack/i.test(down.text), "利用者向けの文面で、内部の情報(URL・トークン・スタック)を出さない: " + down.text);
  ok((await call("GET", "/chat/api/poll?room=main&after=0", { token: T })).status === 200, "復旧したら、そのまま動く");
  fake.failNext(1, 401);
  eq((await call("GET", "/chat/api/poll?room=main&after=0", { token: T })).status, 503, "認証エラー(トークン違い等)も、利用者には 503 として見せる");

  await s.close();
  await fake.close();
  console.log(`chat-live OK: ${n} checks`);
  process.exit(0);
})().catch((e) => { console.log("FAIL:", e.stack.split("\n").slice(0, 5).join("\n")); process.exit(1); });
