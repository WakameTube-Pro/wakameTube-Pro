// ツール「Choco-Abema」(ver.1.8.1)の確認。
//   1) server/abema.js … 環境変数 ABEMA_URL の検査(https だけ・ユーザー名入りは拒否・パスは捨てて origin だけにする)
//   2) views/tools/abema.ejs … 設定ありは「開く」リンク(新しいタブ・noopener)、設定なしは手順の案内。注意書きは常に出る
//   3) views/tools/home.ejs … 「プロキシ」欄にカードが入り、既存のカードの並びは変わらない
//   4) routes/tools.js の本物の /tools/abema を、実際にHTTPで呼んで確認(Cache-Control: no-store・環境変数を変えるとすぐ反映)
//   5) リポジトリに Choco-Abema の本体(作者のコード)を同梱していないこと
// 使い方: node abema.js [ソースのパス。既定 ../src] [実行用フォルダ。既定 ../run (node_modules あり)]
"use strict";
const path = require("path"), assert = require("assert"), fs = require("fs"), http = require("http");
const SRC = path.resolve(process.argv[2] || "../src");
const RUN = path.resolve(process.argv[3] || "../run");
const ejs = require(path.join(RUN, "node_modules", "ejs"));
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); }; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };

const { parseAbemaUrl, getAbemaUrl } = require(path.join(SRC, "server/abema.js"));

// --- 1) ABEMA_URL の検査 ---
eq(parseAbemaUrl("https://my-abema.onrender.com"), "https://my-abema.onrender.com", "https の公開URLは通る");
eq(parseAbemaUrl("  https://my-abema.onrender.com/  "), "https://my-abema.onrender.com", "前後の空白と末尾の / は取る");
eq(parseAbemaUrl("https://my-abema.onrender.com/some/path?x=1#y"), "https://my-abema.onrender.com", "パス・?・# は捨てて origin だけにする(一番上を開く)");
eq(parseAbemaUrl("https://MY-ABEMA.onrender.com:8443"), "https://my-abema.onrender.com:8443", "ホスト名は小文字・ポート番号は残す");
eq(parseAbemaUrl("http://localhost:3000"), "http://localhost:3000", "自分のパソコンでの確認用に、localhost の http は通る");
eq(parseAbemaUrl("http://127.0.0.1:3000/"), "http://127.0.0.1:3000", "127.0.0.1 の http も通る");
for (const bad of [
  "http://my-abema.onrender.com",         // 公開先の http は通さない
  "javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "file:///etc/passwd", "ftp://example.com",
  "https://user:pass@example.com", "https://user@example.com",
  "//example.com", "example.com", "not a url", "", "   ", undefined, null, 123, ["https://example.com"], {},
  "https://" + "a".repeat(300) + ".com",
]) eq(parseAbemaUrl(bad), null, "拒否: " + String(bad).slice(0, 40));
eq(getAbemaUrl({ ABEMA_URL: "https://x.example.com/p" }), "https://x.example.com", "getAbemaUrl は渡した環境変数を読む");
eq(getAbemaUrl({}), null, "未設定は null");
eq(getAbemaUrl({ ABEMA_URL: "" }), null, "空文字は null");
const saved = process.env.ABEMA_URL;
process.env.ABEMA_URL = "https://from-env.example.com";
eq(getAbemaUrl(), "https://from-env.example.com", "引数なしは process.env を読む");
if (saved === undefined) delete process.env.ABEMA_URL; else process.env.ABEMA_URL = saved;

// --- 2) 画面(abema.ejs) ---
const viewFile = path.join(SRC, "views/tools/abema.ejs");
const render = (abemaUrl) => ejs.render(fs.readFileSync(viewFile, "utf8"), { abemaUrl }, { filename: viewFile });

const on = render("https://my-abema.onrender.com");
ok(/<a id="abemaOpen"[^>]*href="https:\/\/my-abema\.onrender\.com\/"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/.test(on), "設定あり: 新しいタブ(noopener noreferrer)で、サイトの一番上を開くリンクがある");
ok(on.includes('id="abemaReady"') && !on.includes('id="abemaSetup"'), "設定あり: 手順の案内は出ない");
ok(on.includes('id="abemaNotes"'), "設定あり: 注意書きが出る");
eq((on.match(/id="abemaOpen"/g) || []).length, 1, "設定あり: 開くリンクは1つだけ");

const off = render(null);
ok(off.includes('id="abemaSetup"') && !off.includes('id="abemaReady"'), "設定なし: 手順の案内が出る");
ok(!off.includes('id="abemaOpen"'), "設定なし: 開くリンクは出ない");
ok(off.includes("ABEMA_URL"), "設定なし: 環境変数の名前が案内に出る");
ok(off.includes('id="abemaNotes"'), "設定なし: 注意書きは出る");
ok(on.includes('href="/tools"') && off.includes('href="/tools"'), "どちらも一覧へ戻るリンクがある");

// 注意書きの中身(中継サーバー経由・規約・登録の止め方)
for (const [label, html] of [["設定あり", on], ["設定なし", off]]) {
  const notes = html.slice(html.indexOf('id="abemaNotes"'));
  ok(notes.includes("Cloudflare Workers") && notes.includes("Cookie"), label + ": 中継(Workers)を通り、ログイン情報もそこを通ることを書いている");
  ok(notes.includes("利用規約"), label + ": ABEMAの利用規約に触れるおそれを書いている");
  ok(notes.includes("LINK_REGISTRATION_ENDPOINTS") && notes.includes("off"), label + ": 公開URLの自動登録の止め方を書いている");
}
// 画面に差し込むURLは必ずエスケープされる(parseAbemaUrl を通らない値が来ても壊れない)
const evil = render('https://x.example.com/"><script>alert(1)</script>');
ok(!evil.includes("<script>alert(1)</script>"), "画面側でも、URLの中の < > \" はエスケープされる");

// --- 3) ツール一覧のカード ---
const homeFile = path.join(SRC, "views/tools/home.ejs");
const home = ejs.render(fs.readFileSync(homeFile, "utf8"), {}, { filename: homeFile });
const start = home.indexOf(">プロキシ<"), end = home.indexOf(">その他のツール<", start);
ok(start > 0 && end > start, "「プロキシ」〜「その他のツール」の範囲を取り出せる");
const section = home.slice(start, end);
ok(section.includes(">Choco-Abema<") && /<a href="\/tools\/abema"/.test(section), "プロキシ欄に Choco-Abema のカードがあり、/tools/abema へ行く");
ok(!home.slice(0, start).includes("/tools/abema") && !home.slice(end).includes("/tools/abema"), "カードはプロキシ欄だけにある");

// --- 4) 本物のルートをHTTPで確認 ---
const express = require(path.join(RUN, "node_modules", "express"));
const toolsRouter = require(path.join(RUN, "routes/tools.js"));
const app = express();
app.set("view engine", "ejs"); app.set("views", path.join(RUN, "views"));
app.use("/tools", toolsRouter);
const get = (port, p) => new Promise((resolve, reject) => {
  http.get({ host: "127.0.0.1", port, path: p }, (r) => { let b = ""; r.on("data", (d) => b += d); r.on("end", () => resolve({ status: r.statusCode, headers: r.headers, body: b })); }).on("error", reject);
});
(async () => {
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const port = server.address().port;
  try {
    delete process.env.ABEMA_URL;
    let r = await get(port, "/tools/abema");
    eq(r.status, 200, "/tools/abema は 200");
    ok(/no-store/.test(r.headers["cache-control"] || ""), "Cache-Control: no-store が付く");
    ok(r.body.includes('id="abemaSetup"') && !r.body.includes('id="abemaOpen"'), "ABEMA_URL なし: 手順の案内");

    process.env.ABEMA_URL = "https://deployed.example.com/ignored?x=1";
    r = await get(port, "/tools/abema");
    ok(r.body.includes('id="abemaOpen"') && r.body.includes('href="https://deployed.example.com/"'), "ABEMA_URL あり: 再起動なしで『開く』リンクに変わる(パスは捨てて一番上)");
    ok(!r.body.includes("ignored"), "付けたパスはページに出ない");

    process.env.ABEMA_URL = "javascript:alert(1)";
    r = await get(port, "/tools/abema");
    ok(r.body.includes('id="abemaSetup"') && !r.body.includes("javascript:alert"), "正しくない ABEMA_URL は、設定なしと同じ扱いでリンクにしない");

    process.env.ABEMA_URL = "http://not-local.example.com";
    r = await get(port, "/tools/abema");
    ok(r.body.includes('id="abemaSetup"') && !r.body.includes('id="abemaOpen"'), "公開先の http:// は、設定なしと同じ扱い");

    r = await get(port, "/tools");
    ok(r.status === 200 && r.body.includes(">Choco-Abema<"), "/tools の一覧にカードが出る");
  } finally {
    if (saved === undefined) delete process.env.ABEMA_URL; else process.env.ABEMA_URL = saved;
    server.close();
  }

  // --- 5) Choco-Abema 本体は同梱していない(作者のコードは UNLICENSED。サイトのリポジトリには入れない) ---
  const walk = (d, out = []) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { if (f.name === "node_modules" || f.name === ".git") continue; const p = path.join(d, f.name); f.isDirectory() ? walk(p, out) : out.push(p); } return out; };
  const files = walk(SRC);
  ok(!files.some((f) => /choco-?abema/i.test(path.relative(SRC, f)) && !/(views\/tools\/abema\.ejs|server\/abema\.js)$/.test(f.split(path.sep).join("/"))), "ファイル名に choco-abema を含む同梱物がない");
  const jsFiles = files.filter((f) => /\.(js|ejs)$/.test(f) && fs.statSync(f).size < 2_000_000);
  const obf = jsFiles.filter((f) => /_0x[0-9a-f]{4,}\(/.test(fs.readFileSync(f, "utf8").slice(0, 400000)));
  eq(obf.map((f) => path.relative(SRC, f)), [], "難読化されたコード(_0x…)が1つも入っていない");

  console.log("abema OK " + n);
})().catch((e) => { console.error(e); process.exit(1); });
