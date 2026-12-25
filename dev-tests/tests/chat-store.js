// チャットの保存先の適合テスト: メモリ版と Upstash(REST)版に「同じ操作」を流し、同じ結果になることを確かめる。
// あわせて、障害(HTTP 500・認証失敗・タイムアウト・型の食い違い)のときの振る舞いと、メモリの上限を確かめる。
// 使い方: node chat-store.js <ソースの絶対パス>
const path = require("path"), assert = require("assert");
const { createFakeUpstash } = require("./fake-upstash.js");
const S = require(path.join(path.resolve(process.argv[2] || "../src"), "server/chat/store.js"));
let n = 0; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };

(async () => {
  const clock = { t: 1_700_000_000_000 }; const now = () => clock.t;
  const fake = await createFakeUpstash({ now });
  const stores = {
    memory: S.createMemoryStore({ now }),
    upstash: S.createUpstashStore({ url: fake.url, token: fake.token }),
  };

  // 同じ手順を両方に流す。各ステップの「期待値」を1つだけ書き、両方がそれになることを確かめる
  const steps = [
    ["get なし", [{ op: "get", key: "a" }], [null]],
    ["set → get", [{ op: "set", key: "a", value: "x" }, { op: "get", key: "a" }], [true, "x"]],
    ["set ttl → ttl", [{ op: "set", key: "t", value: "1", ttl: 10 }, { op: "ttl", key: "t" }, { op: "ttl", key: "a" }, { op: "ttl", key: "zz" }], [true, 10, -1, -2]],
    ["del", [{ op: "del", key: "a" }, { op: "get", key: "a" }], [true, null]],
    ["incr(ttl は新規のときだけ)", [{ op: "incr", key: "c", ttl: 10 }, { op: "incr", key: "c", ttl: 10 }, { op: "incr", key: "c", ttl: 10, by: 3 }], [1, 2, 5]],
    ["incr の ttl", [{ op: "ttl", key: "c" }], [10]],
    ["push → range(新しい順・max で切る)", [
      { op: "push", key: "l", value: "1", max: 3, ttl: 60 }, { op: "push", key: "l", value: "2", max: 3, ttl: 60 },
      { op: "push", key: "l", value: "3", max: 3, ttl: 60 }, { op: "push", key: "l", value: "4", max: 3, ttl: 60 },
      { op: "range", key: "l", n: 10 }, { op: "range", key: "l", n: 2 }, { op: "range", key: "none", n: 5 }],
      [true, true, true, true, ["4", "3", "2"], ["4", "3"], []]],
    ["sadd / sismember / scard / smembers", [
      { op: "sadd", key: "s", member: "a", ttl: 60 }, { op: "sadd", key: "s", member: "b", ttl: 60 }, { op: "sadd", key: "s", member: "a", ttl: 60 },
      { op: "sismember", key: "s", member: "a" }, { op: "sismember", key: "s", member: "z" }, { op: "scard", key: "s" }, { op: "scard", key: "none" }],
      [{ added: true, size: 1 }, { added: true, size: 2 }, { added: false, size: 2 }, true, false, 2, 0]],
    ["srem", [{ op: "srem", key: "s", member: "a" }, { op: "scard", key: "s" }, { op: "srem", key: "s", member: "b" }, { op: "scard", key: "s" }, { op: "smembers", key: "s" }], [true, 1, true, 0, []]],
    ["数値文字列", [{ op: "set", key: "j", value: JSON.stringify({ a: "日本語", b: [1, 2] }) }, { op: "get", key: "j" }], [true, JSON.stringify({ a: "日本語", b: [1, 2] })]],
  ];
  for (const [name, ops, want] of steps) {
    for (const [kind, st] of Object.entries(stores)) eq(await st.exec(ops), want, `[${kind}] ${name}`);
  }
  // incr の期限は「窓の最初の1回」だけ設定される(連続して試行しても窓は延びない = レート制限の要)
  for (const [kind, st] of Object.entries(stores)) {
    await st.exec([{ op: "incr", key: "nx:" + kind, ttl: 10 }]);
  }
  clock.t += 6_000;
  for (const [kind, st] of Object.entries(stores)) {
    eq(await st.exec([{ op: "incr", key: "nx:" + kind, ttl: 10 }, { op: "ttl", key: "nx:" + kind }]), [2, 4], `[${kind}] 2回目の incr は期限を延ばさない(残り4秒)`);
  }
  clock.t += 5_000;
  for (const [kind, st] of Object.entries(stores)) {
    eq(await st.exec([{ op: "incr", key: "nx:" + kind, ttl: 10 }]), [1], `[${kind}] 窓が終われば 1 から数え直す`);
  }
  // 期限切れ: 時計を進める
  clock.t += 11_000;
  for (const [kind, st] of Object.entries(stores)) {
    eq(await st.exec([{ op: "get", key: "t" }, { op: "incr", key: "c", ttl: 10 }, { op: "ttl", key: "c" }]), [null, 1, 10], `[${kind}] 期限切れ後: set は消え、incr は 1 から数え直す`);
  }
  clock.t += 61_000;
  for (const [kind, st] of Object.entries(stores)) eq(await st.exec([{ op: "range", key: "l", n: 5 }, { op: "scard", key: "s" }]), [[], 0], `[${kind}] リストの期限切れ`);

  // 1回の exec は、Upstash では HTTP リクエスト1回
  const before = fake.stats.requests;
  await stores.upstash.exec([{ op: "get", key: "a" }, { op: "incr", key: "q", ttl: 5 }, { op: "range", key: "l", n: 3 }, { op: "sadd", key: "s2", member: "x", ttl: 5 }]);
  eq(fake.stats.requests - before, 1, "複数の操作は HTTP 1回にまとまる");
  eq(await stores.upstash.exec([]), [], "空の exec は通信しない");

  // ---- 障害 ----
  const failing = async (fn) => { try { await fn(); } catch (e) { return e; } return null; };
  fake.failNext(1, 500);
  let e = await failing(() => stores.upstash.exec([{ op: "get", key: "a" }]));
  eq([e && e.name, /http 500/.test(e && e.message)], ["StoreError", true], "HTTP 500 は StoreError");
  e = await failing(() => S.createUpstashStore({ url: fake.url, token: "wrong" }).exec([{ op: "get", key: "a" }]));
  eq([e && e.name, /http 401/.test(e && e.message), (e.message.includes("wrong"))], ["StoreError", true, false], "認証失敗は StoreError。トークンはメッセージに出ない");
  fake.setDelay(300);
  e = await failing(() => S.createUpstashStore({ url: fake.url, token: fake.token, timeoutMs: 50 }).exec([{ op: "get", key: "a" }]));
  eq([e && e.name, /unreachable/.test(e && e.message)], ["StoreError", true], "タイムアウトは StoreError");
  fake.setDelay(0);
  e = await failing(() => S.createUpstashStore({ url: "http://127.0.0.1:1", token: "x", timeoutMs: 500 }).exec([{ op: "get", key: "a" }]));
  eq([e && e.name, e && e.message.includes("127.0.0.1")], ["StoreError", false], "接続できないときも StoreError。URL はメッセージに出ない");
  await stores.upstash.exec([{ op: "set", key: "w", value: "1" }]);
  e = await failing(() => stores.upstash.exec([{ op: "range", key: "w", n: 3 }]));
  eq([e && e.name, /WRONGTYPE/.test(e && e.message)], ["StoreError", true], "型の食い違いは StoreError");
  e = await failing(() => stores.upstash.exec([{ op: "nope" }]));
  eq(e && e.name, "StoreError", "未知の操作は StoreError");
  e = await failing(() => stores.memory.exec([{ op: "nope" }]));
  eq(e && e.name, "StoreError", "メモリ版も未知の操作は StoreError");

  // ---- メモリの上限 ----
  const small = S.createMemoryStore({ now, maxKeys: 50 });
  for (let i = 0; i < 500; i++) await small.exec([{ op: "incr", key: "ip:" + i, ttl: 3600 }]);
  eq(small.size() <= 50, true, "キーが増えても上限(maxKeys)を超えない: " + small.size());
  await small.exec([{ op: "set", key: "keep", value: "1" }]);
  eq((await small.exec([{ op: "get", key: "keep" }]))[0], "1", "上限付近でも直前に書いたものは読める");

  // ---- 環境変数の選び方 ----
  eq(S.storeFromEnv({}).kind, "memory", "設定なし → memory");
  eq(S.storeFromEnv({ UPSTASH_REDIS_REST_URL: "https://x.upstash.io", UPSTASH_REDIS_REST_TOKEN: "t" }).kind, "upstash", "Upstash の環境変数");
  eq(S.storeFromEnv({ KV_REST_API_URL: "https://x.upstash.io", KV_REST_API_TOKEN: "t" }).kind, "upstash", "Vercel KV の環境変数");
  eq(S.storeFromEnv({ UPSTASH_REDIS_REST_URL: "https://x.upstash.io" }).kind, "memory", "トークンだけ/URLだけ → memory");
  eq(S.storeFromEnv({ UPSTASH_REDIS_REST_URL: "javascript:alert(1)", UPSTASH_REDIS_REST_TOKEN: "t" }).kind, "memory", "URL が http(s) でなければ使わない");
  eq(S.isServerless({}), false, "手元/常時サーバー");
  for (const k of ["NETLIFY", "SITE_ID", "VERCEL", "AWS_LAMBDA_FUNCTION_NAME", "LAMBDA_TASK_ROOT"]) eq(S.isServerless({ [k]: "1" }), true, "サーバーレス判定: " + k);

  await fake.close();
  console.log(`chat-store OK: ${n} checks`);
})().catch((e) => { console.log("FAIL:", e.message); process.exit(1); });
