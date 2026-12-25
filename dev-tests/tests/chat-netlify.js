// チャット: Netlify の関数(serverless-http 経由)で、JSON の受け取り・Cookie・IP ヘッダが期待どおりに動くかを、擬似イベントで確かめる。
// 本物の Netlify ではなく、AWS Lambda 形式のイベントを手で作って handler に渡す(Netlify の関数は Lambda 互換)。
// 使い方: node chat-netlify.js <npm install 済みの実行用ディレクトリ>
const path = require("path"), assert = require("assert");
const { createFakeUpstash } = require("./fake-upstash.js");
const root = path.resolve(process.argv[2] || "../run");
console.error = () => {};
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); }; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };
(async () => {
  const fake = await createFakeUpstash();
  Object.assign(process.env, {
    SESSION_SECRET: "x".repeat(40), CHAT_ADMIN_PASSWORD: "admin-pass-1", SITE_ID: "netlify-sim", // LOGIN_PASSWORD は指定しない(既定の "wakame" でログインする)
    UPSTASH_REDIS_REST_URL: fake.url, UPSTASH_REDIS_REST_TOKEN: fake.token,
  });
  const { handler } = require(path.join(root, "netlify/functions/server.js"));
  const ev = (method, p, { headers = {}, body, query } = {}) => ({
    httpMethod: method, path: p, rawPath: p, headers: { host: "example.netlify.app", "x-forwarded-proto": "https", "x-forwarded-for": "198.51.100.7", ...headers },
    multiValueHeaders: {}, queryStringParameters: query || null, body: body === undefined ? null : body, isBase64Encoded: false, requestContext: {},
  });
  const call = async (...a) => { const r = await handler(ev(...a), {}); let json = null; try { json = JSON.parse(r.body); } catch {} return { ...r, json }; };

  const login = await call("POST", "/login", { headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=wakame" });
  const setCookie = [].concat(login.multiValueHeaders && login.multiValueHeaders["set-cookie"] || login.headers["set-cookie"] || []);
  const cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
  ok(login.statusCode === 200 && cookie, "Netlify 経由でサイトにログインできる: " + login.statusCode);

  const J = (method, p, { token, body, query, ip } = {}) => call(method, p, {
    body: body === undefined ? undefined : JSON.stringify(body), query,
    headers: { cookie, "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}), ...(ip ? { "x-nf-client-connection-ip": ip } : {}) },
  });
  const page = await call("GET", "/chat", { headers: { cookie } });
  ok(page.statusCode === 200 && page.body.includes('data-closed=""'), "Netlify 経由でチャットのページが開く(Upstash あり)");
  const j = await J("POST", "/chat/api/join", { body: { name: "たろう", agree: true }, ip: "203.0.113.50" });
  ok(j.statusCode === 200 && j.json && j.json.ok && j.json.token, "JSON の本体が読め、入室できる: " + j.statusCode + " " + String(j.body).slice(0, 100));
  const T = j.json.token;
  // 時計が進んでいない(入ったばかり)ので、2秒後の送信を想定して、ここでは1通だけ
  const s = await J("POST", "/chat/api/send", { token: T, body: { room: "main", text: "こんにちは" } });
  ok(s.statusCode === 200 && s.json.ok, "送信できる: " + String(s.body).slice(0, 100));
  const p = await J("GET", "/chat/api/poll", { token: T, query: { room: "main", after: "0" } });
  eq(p.json.msgs.map((m) => m.x), ["こんにちは"], "poll(クエリ文字列)で読める");
  eq(p.headers["cache-control"], "no-store", "Netlify 経由でも no-store");
  const bad = await call("POST", "/chat/api/send", { headers: { cookie, "content-type": "application/json", authorization: "Bearer " + T }, body: "{broken" });
  eq([bad.statusCode, bad.json && bad.json.code], [400, "bad-request"], "壊れた JSON も、Netlify 経由で JSON の 400");
  // IP: Netlify のヘッダごとに回線を数える。偽のヘッダを付けても、保存先に IP は残らない
  const buckets = [...fake.db.entries()].filter(([k]) => k.startsWith("wkc:nd:"));
  eq(buckets.length, 1, "新しい端末のカウンターが1つできた");
  ok(![...fake.db.keys()].some((k) => k.includes("203.0.113") || k.includes("198.51.100")), "保存先に IP が残らない(Netlify のヘッダも、X-Forwarded-For も)");
  // 利用者の回線が x-nf-client-connection-ip で分かれる(別の回線は別のカウンター)
  await J("POST", "/chat/api/join", { body: { name: "はなこ", agree: true }, ip: "203.0.113.51" });
  eq([...fake.db.keys()].filter((k) => k.startsWith("wkc:nd:")).length, 2, "別の回線(別のヘッダ値)は別に数える");
  // 管理 API(Authorization ヘッダ)も通る
  const al = await J("POST", "/chat/api/admin/login", { body: { password: "admin-pass-1" } });
  ok(al.statusCode === 200 && al.json.token, "管理人ログインも Netlify 経由で通る");
  const st = await J("GET", "/chat/api/admin/state", { token: al.json.token, query: { room: "main" } });
  ok(st.statusCode === 200 && st.json.messages.length === 1, "管理画面のデータも読める");
  // サイトの門番(Cookie なし)
  const anon = await call("POST", "/chat/api/join", { headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "x", agree: true }) });
  ok(anon.statusCode !== 200, "Cookie なしでは API は使えない: " + anon.statusCode);
  await fake.close();
  console.log(`chat-netlify OK: ${n} checks`);
  process.exit(0);
})().catch((e) => { console.log("FAIL:", e.stack.split("\n").slice(0, 5).join("\n")); process.exit(1); });
