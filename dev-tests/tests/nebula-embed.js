// views/tools/home.ejs の「その他のツール」欄に足した「NEBULA」のカードと、views/tools/emb.ejs の
// siteMap に足した埋め込み先(neb)が、正しく対応していることの確認(搭載ではなく埋め込みになっていること)。
// 本物の views/tools/home.ejs・emb.ejs を ejs でレンダリングして確かめる(サーバーは起動しない、静的な確認)。
// 使い方: node nebula-embed.js [ソースのパス。既定 ../src] [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), assert = require("assert"), fs = require("fs");
const SRC = path.resolve(process.argv[2] || "../src");
const RUN = path.resolve(process.argv[3] || "../run"); // ejsはnpm installしてある方(run)から読む
const ejs = require(path.join(RUN, "node_modules", "ejs"));
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); }; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };

const render = (rel) => ejs.render(fs.readFileSync(path.join(SRC, rel), "utf8"), {}, { filename: path.join(SRC, rel) });
const html = render("views/tools/home.ejs");
const embHtml = render("views/tools/emb.ejs");

const NEBULA_URL = "https://script.google.com/a/macros/tanabe.ed.jp/s/AKfycbwt-jPRM-MOlYoqOLja2eLq_FLeIPHv2LzganSylub1P2asCA-AFs-j1pfg8ixGVtdw/exec";

// --- emb.ejs の siteMap に、id:neb が正しいURLで入っていること ---
const siteMapSrc = embHtml.slice(embHtml.indexOf("const siteMap"), embHtml.indexOf("};", embHtml.indexOf("const siteMap")) + 2);
ok(new RegExp("'neb':\\s*'" + NEBULA_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "'").test(siteMapSrc), "siteMapに neb -> NEBULAのURL が入っている");

// --- home.ejs の「その他のツール」欄 ---
const start = html.indexOf(">その他のツール<");
ok(start > 0, "「その他のツール」の見出しがある");
const section = html.slice(start, html.indexOf("</section>", start));

ok(section.includes(">NEBULA<"), "「NEBULA」のカードがある");
ok(/<a[^>]*href="\/tools\/emb\?id=neb"[^>]*>ツールを使用<\/a>/.test(section), "/tools/emb?id=neb へのリンク(他の埋め込みカードと同じ文言)");

// 「Utopia Proxy」のような外部への直リンク(target=_blank)にはなっていない(=搭載ではなく埋め込み)
const nebStart = section.indexOf(">NEBULA<");
const nebCard = section.slice(Math.max(0, nebStart - 400), nebStart + 400);
ok(!/target="_blank"/.test(nebCard), "新しいタブで直接開くリンクにはしていない(埋め込みのため)");
ok(!nebCard.includes(NEBULA_URL), "カードの説明文やリンクに、埋め込み先の生URLをそのまま書いていない(idで中継)");

// 既存のカード(AI Chat・ワールドモニター・RTEMなど)は変えていない。末尾に1枚増えている
const titles = [...section.matchAll(/<h3 class="app-title">([\s\S]*?)<\/h3>/g)].map((m) => m[1].replace(/<br\s*\/?>/g, " "));
eq(titles, [
  "小さい画面に 埋め込む", "Invidious API チェッカー", "HTMLを取得", "HTML Proxy", "画像プロキシ",
  "AI Chat by Puter.js", "ワールドモニター", "リアルタイム地震監視 RTEM", "NEBULA Virtual Economy",
], "既存のカードの並びはそのまま、末尾に追加されている");

// 前回(1.7.3)の「プロキシ」欄(Utopia Proxy)は変えていない
ok(html.includes(">Utopia Proxy<"), "前回追加した Utopia Proxy のカードはそのまま残っている");

console.log("nebula-embed OK " + n);
