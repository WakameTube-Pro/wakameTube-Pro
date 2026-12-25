// chat-e2e.js 用のサーバー(別プロセス)。実アプリ + 偽 Upstash を起動し、サーバー側の「時計」だけを進められるようにする。
// 親からのメッセージ: {advance: 秒} 時計を進める / {failNext: n} 保存先を n 回だけ落とす
const path = require("path");
const root = path.resolve(process.argv[2]);
let offset = 0; const realNow = Date.now.bind(Date); Date.now = () => realNow() + offset;
console.error = () => {};
const { createFakeUpstash } = require("./fake-upstash.js");
(async () => {
  const fake = await createFakeUpstash({ now: () => Date.now() });
  Object.assign(process.env, {
    SESSION_SECRET: "x".repeat(40), CHAT_ADMIN_PASSWORD: "admin-pass-1", SITE_ID: "e2e", // LOGIN_PASSWORD は指定しない(既定の "wakame" でログインする)
    UPSTASH_REDIS_REST_URL: fake.url, UPSTASH_REDIS_REST_TOKEN: fake.token,
  });
  const app = require(path.join(root, "server.js"));
  const srv = app.listen(0, "127.0.0.1", () => process.send({ port: srv.address().port }));
  process.on("message", (m) => {
    if (m.advance) offset += m.advance * 1000;
    if (m.failNext) fake.failNext(m.failNext, 500);
  });
})();
