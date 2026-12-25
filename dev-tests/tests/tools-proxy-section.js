// views/tools/home.ejs の「プロキシ」欄に、足したカード(Utopia Proxy)が正しく入っていることの確認。
// 本物の views/tools/home.ejs を ejs でレンダリングして確かめる(サーバーは起動しない、静的な確認)。
// 使い方: node tools-proxy-section.js [ソースのパス。既定 ../src]
"use strict";
const path = require("path"), assert = require("assert"), fs = require("fs");
const SRC = path.resolve(process.argv[2] || "../src");
const RUN = path.resolve(process.argv[3] || "../run"); // ejsはnpm installしてある方(run)から読む
const ejs = require(path.join(RUN, "node_modules", "ejs"));
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); }; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };

const html = ejs.render(fs.readFileSync(path.join(SRC, "views/tools/home.ejs"), "utf8"), {}, { filename: path.join(SRC, "views/tools/home.ejs") });

// 「プロキシ」の見出しから、次の見出し(その他のツール)までを取り出す
const start = html.indexOf(">プロキシ<");
const end = html.indexOf(">その他のツール<", start);
ok(start > 0 && end > start, "「プロキシ」〜「その他のツール」の範囲を取り出せる");
const section = html.slice(start, end);

ok(section.includes(">Utopia Proxy<"), "「Utopia Proxy」のカードがある");
ok(section.includes("https://github.com/utopia-php/proxy"), "GitHubのリンク先が入っている");
ok(/<a[^>]*href="https:\/\/github\.com\/utopia-php\/proxy"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/.test(section),
  "新しいタブで開く(target=_blank, rel=noopener noreferrer)");
ok(section.includes("このサイトからすぐに使えるブラウザ用プロキシではありません"), "ライブラリであってすぐ使える埋め込みプロキシではない旨の説明がある");

// 既存のカードは変えていない(件数と並び)
const titles = [...section.matchAll(/<h3 class="app-title">([^<]*)<\/h3>/g)].map((m) => m[1]);
eq(titles, ["Proxy Wiki", "ShadowV3", "dogeub", "fern", "Brave", "📱Android", "GUST", "GUST Patcher", "Helios", "Utopia Proxy", "Choco-Abema"],
  "既存のカードの並びはそのまま、末尾に追加されている(ver.1.8.1 で Choco-Abema を追加)");

console.log("tools-proxy-section OK " + n);
