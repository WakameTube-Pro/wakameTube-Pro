// 設置する人向けの説明(ver.1.8.6)の確認。
//   - README に「ログインの設定（環境変数・必須）」の節があり、SESSION_SECRET が必須であることなどが書いてある
//   - README のクイックスタート・Render の手順から、その節へ行ける(リンクが切れていない)
//   - render.yaml が SESSION_SECRET を自動生成する(generateValue)。ほかの設定は変わっていない
//   - README の説明どおりに動く: SESSION_SECRET が無いと起動ログに警告・32文字未満だとログインできない・
//     LOGIN_PASSWORD 未設定なら wakame・設定すれば変わる(実際の server.js を起動して確認)
//   - README に書いた環境変数の既定値(30回/600秒)が、コードと同じ
// 使い方: node setup-docs.js [ソースのパス。既定 ../src] [実行用フォルダ。既定 ../run (node_modules あり)]
"use strict";
const path = require("path"), assert = require("assert"), fs = require("fs"), child = require("child_process"), http = require("http");
const SRC = path.resolve(process.argv[2] || "../src");
const RUN = path.resolve(process.argv[3] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); }; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };
const readme = fs.readFileSync(path.join(SRC, "README.md"), "utf8");

// ---- README の節 ----
const a = readme.indexOf("# 🔑 ログインの設定（環境変数・必須）"), b = readme.indexOf("# 📺 Choco-Abema（任意）");
ok(a > 0 && b > a, "README に「ログインの設定（環境変数・必須）」の節がある(Choco-Abema の節の前)");
const sec = readme.slice(a, b);
ok(/\|\s*`SESSION_SECRET`\s*\|\s*\*\*必須\*\*\s*\|/.test(sec), "表: SESSION_SECRET は「必須」");
ok(sec.includes("32文字以上") && sec.includes("無いと、ログインできず、サイトに入れません"), "SESSION_SECRET は32文字以上・無いとサイトに入れないと書いてある");
ok(/\|\s*`LOGIN_PASSWORD`\s*\|\s*任意\s*\|/.test(sec) && sec.includes("未設定なら `wakame`"), "表: LOGIN_PASSWORD は任意・未設定なら wakame");
ok(/\|\s*`LOGIN_MAX_FAILS`\s*\|\s*任意\s*\|[^\n]*既定 `30`/.test(sec) && /\|\s*`LOGIN_FAIL_WINDOW_SEC`\s*\|\s*任意\s*\|[^\n]*既定 `600`/.test(sec), "表: LOGIN_MAX_FAILS(既定30)・LOGIN_FAIL_WINDOW_SEC(既定600)");
ok(sec.includes("10分のあいだに30回まちがえると") && sec.includes("正しい認証コードでも断ります") && sec.includes("成功すると") , "回数制限の動き(10分に30回・正しい認証コードでも断る・成功で0に戻る)が書いてある");
ok(sec.includes("サーバーレス") && sec.includes("完全には止められません"), "サーバーレスでは完全には止められないと書いてある");
ok(sec.includes("render.yaml") && sec.includes("Blueprint") && sec.includes("自動で作られます"), "Render の Blueprint なら SESSION_SECRET が自動で作られると書いてある");
ok(sec.includes("randomBytes(32)"), "ランダムな文字列の作り方の例がある");
ok(sec.includes("package-lock.json") && sec.includes("npm install"), "依存パッケージを固定していること・package-lock.json の更新のしかたが書いてある");

// ---- リンク ----
const anchor = "#-ログインの設定環境変数必須";
const links = readme.split(anchor).length - 1;
ok(links >= 2, "クイックスタートと Render の手順から、節へのリンクがある(" + links + " か所)");
const quick = readme.slice(readme.indexOf("4. 作成したプロジェクトをRenderなどにデプロイ！"), readme.indexOf("4. 作成したプロジェクトをRenderなどにデプロイ！") + 200);
ok(quick.includes("SESSION_SECRET") && quick.includes(anchor), "クイックスタートの手順4に、SESSION_SECRET と節へのリンクがある");
const render = readme.slice(readme.indexOf("### 🛠 Renderでのデプロイ手順"), readme.indexOf("### 🛠 Hugging Face Spacesでのデプロイ手順"));
ok(/4\. 「Environment Variables」で \*\*`SESSION_SECRET`\*\* を追加/.test(render) && /5\. Instance Typeを「Free」/.test(render) && /6\. 数分待つと完了です/.test(render), "Render の手順に、環境変数の追加の手順(4)が入り、番号が 5・6 に繰り下がっている");
ok(render.includes("render.yaml") && render.includes("「Web Service」から手で作る場合"), "Render の手順: Blueprint と Web Service の違い(Web Service は render.yaml を読まない)が書いてある");
// 見出しから GitHub のアンカーを作って、リンクが切れていないか確かめる(絵文字・記号を除き、空白を - にする)
const slug = (h) => h.replace(/^#+\s*/, "").toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s/g, "-");
const headings = readme.split("\n").filter((l) => /^#{1,6}\s/.test(l)).map(slug);
ok(headings.includes(anchor.slice(1)), "リンク先のアンカーは、見出しから作られるものと一致する: " + anchor);

// ---- render.yaml ----
const yaml = fs.readFileSync(path.join(SRC, "render.yaml"), "utf8");
ok(/- key: SESSION_SECRET\n\s+generateValue: true/.test(yaml), "render.yaml: SESSION_SECRET を generateValue: true で自動生成");
ok(!/SESSION_SECRET\n\s+value:/.test(yaml), "render.yaml: SESSION_SECRET に、固定の値を書いていない");
ok(/- key: NODE_VERSION\n\s+value: 24/.test(yaml) && yaml.includes("buildCommand: npm install") && yaml.includes("startCommand: npm start"), "render.yaml: そのほかの設定(Node 24・build・start)は変わっていない");
ok(!/LOGIN_PASSWORD/.test(yaml), "render.yaml: LOGIN_PASSWORD は書かない(未設定なら wakame。決めるのは設置する人)");

// ---- 実際に起動して確認 ----
const login = (port, password) => new Promise((resolve, reject) => {
  const body = "password=" + encodeURIComponent(password);
  const req = http.request({ host: "127.0.0.1", port, path: "/login", method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body) } }, (r) => { r.resume(); r.on("end", () => resolve(r.statusCode)); });
  req.on("error", reject); req.end(body);
});
const freePort = () => new Promise((resolve) => { const s = http.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); }); });
function start(env) {
  return freePort().then((port) => new Promise((resolve) => {
    const e = Object.assign({}, process.env, { PORT: String(port) });
    for (const k of ["SESSION_SECRET", "LOGIN_PASSWORD"]) delete e[k];
    Object.assign(e, env);
    const p = child.spawn(process.execPath, ["server.js"], { cwd: RUN, env: e });
    let out = ""; p.stdout.on("data", (d) => out += d); p.stderr.on("data", (d) => out += d);
    const t0 = Date.now();
    (function wait() { if (/Server running on/.test(out) || Date.now() - t0 > 20000) return resolve({ port, p, get out() { return out; } }); setTimeout(wait, 100); })();
  }));
}
(async () => {
  let s = await start({});
  ok(/\[auth\] 環境変数 SESSION_SECRET.*ログインできません/.test(s.out), "SESSION_SECRET が無いと、起動のログに警告が出る(設置する人が気づける)");
  eq(await login(s.port, "wakame"), 503, "SESSION_SECRET が無いと、ログインは 503");
  s.p.kill();
  s = await start({ SESSION_SECRET: "x".repeat(31) });
  ok(/\[auth\]/.test(s.out) && (await login(s.port, "wakame")) === 503, "SESSION_SECRET が31文字だと、警告が出て、ログインできない(32文字以上が必要)");
  s.p.kill();
  s = await start({ SESSION_SECRET: "x".repeat(32) });
  ok(!/\[auth\]/.test(s.out), "SESSION_SECRET が32文字なら、警告は出ない");
  eq(await login(s.port, "wakame"), 200, "LOGIN_PASSWORD 未設定なら、wakame でログインできる");
  eq(await login(s.port, "other"), 401, "それ以外のコードは 401");
  s.p.kill();
  s = await start({ SESSION_SECRET: "y".repeat(40), LOGIN_PASSWORD: "my-secret-code" });
  eq(await login(s.port, "my-secret-code"), 200, "LOGIN_PASSWORD を設定したら、そのコードでログインできる");
  eq(await login(s.port, "wakame"), 401, "LOGIN_PASSWORD を設定したら、wakame ではログインできなくなる");
  s.p.kill();
  // README の既定値と、コードの既定値が同じ
  const lim = require(path.join(SRC, "server/login-limit.js")).fromEnv({});
  ok(lim.max === 30 && lim.windowMs === 600 * 1000, "README の表の既定値(30回 / 600秒)は、コードの既定値と同じ");
  console.log("setup-docs OK " + n);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
