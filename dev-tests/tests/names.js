// サイトの名称(わかめtube Pro)のテスト。旧名称が許可した箇所以外に残っていないこと / 新名称が主な場所にあること /
// 変えてはいけないもの(保存データのキー・バックアップの識別子・上流の表記・外部ID)が残っていることを確かめる。
// 一括置換で、利用者の履歴・お気に入りや過去のバックアップを壊さないための、番人。
// 使い方: node names.js <ソースの絶対パス> [npm install 済みの実行用ディレクトリ(あれば、実際に表示されるページも確かめる)]
const fs = require("fs"), path = require("path"), assert = require("assert");
const SRC = path.resolve(process.argv[2] || "../src");
const RUN = process.argv[3] ? path.resolve(process.argv[3]) : null;
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); };
const read = (p) => fs.readFileSync(path.join(SRC, p), "utf8");
const NEW = "わかめtube Pro";

// ---- 1) 旧い表示名は、許可した箇所以外に残っていない ----
function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".git") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p); else yield p;
  }
}
const OLD = /わかめ\s*tube\s*Plus|WKT Plus|わかめtube-pro|by ZZzzzzNN/i;
// 上流(わかめtube Plus)への言及・クレジット・ライセンス・上流リポジトリの案内は、そのまま残す
const HISTORY = /\*\*ver\.1\.6\.[12]\*\*|<strong>ver\.1\.6\.[12]<\/strong>/; // 更新ログ・ヘルプの履歴は、その版の記録なので、当時の名称のまま残る
// ver.1.8.2: 「わかめtube Plus」は、いまも開発が続く別のプロジェクト。Pro との関係を説明する文(「Plusになかった機能を追加」「Plusの開発は終わっていません」「Plusとの違いは？」)は、
// README・ヘルプ・package.json の説明文に限って許可する(サイトの名前として Plus が出てくるのは、引き続き許可しない)
const PLUS_REF = /わかめtube Plus\s*」?\s*(?:にはなかった|になかった|の開発は終わっていません|との違いは)/;
const plusRefAllowed = (rel, line) => (rel === "README.md" || rel === "views/blog/wkthelp.ejs" || rel === "package.json") && PLUS_REF.test(line);
const allowed = (rel, line) => plusRefAllowed(rel, line) || (rel === "README.md" || rel === "views/blog/wkthelp.ejs") && HISTORY.test(line) || rel === "README.md" && (/toka-kun\/wkt-Plus/.test(line) || /^- わかめtube Plus 開発$/.test(line.trim()) || /追加・改変されたプログラム部分/.test(line) || /上流\(わかめtube Plus\)/.test(line)); // 最後は更新履歴の、上流への言及
const left = [];
for (const p of walk(SRC)) {
  const rel = path.relative(SRC, p).split(path.sep).join("/");
  if (/(^|\/)(minecraft\.html|tailwindcss\.js)$/.test(rel) || !/\.(js|ejs|json|md|html|toml|ya?ml|css|txt)$/.test(rel) && rel !== "LICENSE" && rel !== "Dockerfile" && rel !== "Procfile") continue;
  let t; try { t = fs.readFileSync(p, "utf8"); } catch { continue; }
  t.split("\n").forEach((l, i) => { if (OLD.test(l) && !allowed(rel, l)) left.push(`${rel}:${i + 1}: ${l.trim().slice(0, 90)}`); });
}
assert.deepStrictEqual(left, [], "旧い表示名が残っている:\n  " + left.join("\n  ")); n++;

// ---- 2) 新しい名称が、主な場所にある ----
const must = [
  ["views/tube/home.ejs", `<h1 class="text-4xl font-bold text-white mb-3">${NEW}</h1>`, "ホームの見出し"],
  ["views/tube/home.ejs", `${NEW}を作ってみる`, "ホームの案内文"],
  ["views/tube/trend.ejs", `content="${NEW}"`, "共有時のタイトル(og:title)"],
  ["views/tube/trend.ejs", `content="${NEW} | まっしろになっていく"`, "共有時のサイト名(og:site_name)"],
  ["views/app/list.ejs", `<title>${NEW}</title>`, "ブラウザのタブ名"],
  ["views/other/home.ejs", `<h3 class="app-title">${NEW}</h3>`, "サイト集の「本YouTubeサイト」"],
  ["public/js/tube.js", `<span>${NEW}</span>`, "メニューの見出し"],
  ["public/js/tube.js", `brand.textContent = "${NEW}"`, "ヘッダーのロゴ文字"],
  ["public/js/tube.js", `${NEW}のバックアップではありません`, "バックアップ読み込みのエラー文"],
  ["views/blog/wkthelp.ejs", `${NEW} の<a href="/wkt/shorts">ショート</a>の画面で`, "ヘルプ(本文)"],
  ["views/game/home.ejs", `${NEW} 収録ゲーム`, "ゲーム一覧の見出し"],
  ["README.md", `# ${NEW}へようこそ！`, "README の見出し"],
  ["README.md", `title: ${NEW}`, "README の Space のタイトル"],
  ["render.yaml", `name: ${NEW}`, "render.yaml のサービス名"],
];
for (const [file, s, label] of must) ok(read(file).includes(s), `${label}(${file})に「${s}」が無い`);
const pkg = JSON.parse(read("package.json"));
ok(pkg.name === "wakame-tube-pro", "package.json の name: " + pkg.name);
ok(/^\d+\.\d+\.\d+$/.test(pkg.version), "package.json の version の形式");
const help = read("views/blog/wkthelp.ejs");
ok(!/わかめtubePlus/.test(help), "ヘルプに旧い表示名(Plus)が無い");
// ヘルプの FAQ の題名(「作ってみたい」)は、新しい名称で1件だけある(古い名称の題名は無い)
ok((help.match(/<span class="faq-title">わかめtube Proを作ってみたい<\/span>/g) || []).length === 1, "ヘルプの題名");
ok(!/faq-title">わかめtube(Plus|-pro)/.test(help), "ヘルプに旧い名称の題名が無い");
ok(!/by ZZzzzzNN/.test(help.split("\n").filter((l) => !HISTORY.test(l)).join("\n")), "ヘルプ(履歴の行を除く)に「by ZZzzzzNN」が無い");

// ---- 3) 変えてはいけないもの ----
const keep = [
  ["public/js/tube.js", '"wakametubehistory"', "履歴の保存キー(変えると利用者の履歴が見えなくなる)"],
  ["public/js/tube.js", '"wakametubefavorites"', "お気に入りの保存キー"],
  ["public/js/tube.js", 'app: "wakametubeplus"', "バックアップの識別子(書き出し)"],
  ["public/js/tube.js", 'j.app !== "wakametubeplus"', "バックアップの識別子(読み込み。変えると過去のバックアップが読めなくなる)"],
  ["views/tube/cl/history.ejs", 'STORE_KEY = "wakametubehistory"', "履歴ページの保存キー"],
  ["views/tube/cl/fav.ejs", 'STORE_KEY = "wakametubefavorites"', "お気に入りページの保存キー"],
  ["routes/wakametube.js", "WakameTube-Pro/wakameTube-Pro/refs/heads/main/version.json", "更新確認の比較先(ver.1.8.5 で、Plus のリポジトリから Pro 自身のリポジトリ(main)の version.json に変更)"],
  ["views/tube/home.ejs", "count.getloli.com/@wakametube-pro-20261216?name=wakametube-pro-20261216", "アクセスカウンターの ID(変えると別のカウンターになる。ver.1.7.1 のリセットで wkt-plus から変更。次にリセットするときは、ここも同じ名前に直す)"],
  ["views/home/login.ejs", "accaii.com/wktplus/analyze.js", "アクセス解析の ID"],
  ["LICENSE", "rest of wkt-Plus", "ライセンスの文面"],
  ["README.md", "わかめtube Plusのレポジトリは[こちら](https://github.com/toka-kun/wkt-Plus)", "上流リポジトリの案内"],
  ["README.md", "- わかめtube Plus 開発", "クレジット"],
  ["views/blog/wkthelp.ejs", "https://github.com/toka-kun/wkt-Plus", "ヘルプ内の上流リポジトリの URL"],
];
for (const [file, s, label] of keep) ok(read(file).includes(s), `変えてはいけない: ${label}(${file})`);
// 保存キーは1か所でも変わると、履歴・お気に入りが読み書きできなくなる。出現回数まで固定する(1.6.0 の時点の数)
const tubeJs = read("public/js/tube.js");
for (const [s, count] of [['"wakametubehistory"', 3], ['"wakametubefavorites"', 5], ['app: "wakametubeplus"', 1], ['j.app !== "wakametubeplus"', 1]])
  ok(tubeJs.split(s).length - 1 === count, `tube.js の ${s} は ${count} か所のまま(実際 ${tubeJs.split(s).length - 1})`);
// 名称の後ろの「by ZZzzzzNN」は外した。Scratch アカウントへの案内は、別の意味なので残す
for (const f of ["views/tube/home.ejs", "views/tube/trend.ejs", "views/app/list.ejs", "views/other/home.ejs", "public/js/tube.js"]) ok(!/by ZZzzzzNN/.test(read(f)), "名称の後ろに「by ZZzzzzNN」が付いていない: " + f);
ok((help.match(/https:\/\/scratch\.mit\.edu\/users\/ZZzzzzNN\//g) || []).length === 2, "ヘルプの Scratch アカウントの案内(別の意味の ZZzzzzNN)は、2か所とも残っている");

// ---- 4) チャットの予約名 ----
const T = require(path.join(SRC, "server/chat/text.js"));
for (const bad of ["わかめtube運営", "tube-pro運営", "ＰＲＯ運営", "pro運営", "管理人", "ＡＤＭＩＮ"]) {
  const r = T.checkName(bad); ok(!r.ok && r.code === "name-reserved", `予約名として断る: ${bad} => ${JSON.stringify(r)}`);
}
ok(!T.checkName("わかめtube Pro運営").ok, "13文字の「わかめtube Pro運営」も(長さで)断られる");
for (const bad of ["tubePro運営", "ＴＵＢＥ ＰＲＯ 運営"]) { const r = T.checkName(bad); ok(!r.ok && r.code === "name-reserved", `予約名(大文字・空白・全角でも): ${bad} => ${JSON.stringify(r)}`); }
ok(T.checkName("わかめ").ok && T.checkName("ぷろ").ok, "ふつうの名前は通る");

// ---- 5) 実際に表示されるページ(実行用ディレクトリがあるときだけ) ----
async function live() {
  delete process.env.LOGIN_PASSWORD; process.env.SESSION_SECRET = "x".repeat(40); // LOGIN_PASSWORD は指定しない(既定の "wakame" でログインする)
  for (const k of ["CHAT_ADMIN_PASSWORD", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "SITE_ID"]) delete process.env[k];
  console.error = () => {};
  const app = require(path.join(RUN, "server.js"));
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = "http://127.0.0.1:" + srv.address().port;
  const login = await fetch(base + "/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=wakame" });
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const get = async (p) => { const r = await fetch(base + p, { headers: { cookie } }); return { status: r.status, text: await r.text() }; };
  for (const [p, want] of [["/wkt", `<h1 class="text-4xl font-bold text-white mb-3">${NEW}</h1>`], ["/blog/b/wkthelp", `${NEW} の<a href="/wkt/shorts">ショート</a>の画面で`], ["/other", `<h3 class="app-title">${NEW}</h3>`], ["/game", `${NEW} 収録ゲーム`]]) {
    const r = await get(p);
    ok(r.status === 200 && r.text.includes(want), `実際のページ ${p} に「${want}」が表示される(status ${r.status})`);
    ok(!OLD.test(r.text.split("\n").filter((l) => !HISTORY.test(l) && !(p === "/blog/b/wkthelp" && PLUS_REF.test(l))).join("\n").replace(/toka-kun\/wkt-Plus/g, "")), `実際のページ ${p} に旧い表示名・作者表記が出ない`);
  }
  srv.close();
}
(async () => { if (RUN) await live(); console.log(`names OK: ${n} checks` + (RUN ? " (実際のページも確認)" : "(静的な確認のみ)")); process.exit(0); })().catch((e) => { console.log("FAIL:", e.message); process.exit(1); });
