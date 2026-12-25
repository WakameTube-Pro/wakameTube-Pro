// README.md の紹介文・クレジットに足した内容(わかめtube Proのレポジトリ・Claudeのクレジット)の確認。
// ver.1.8.2: 「Plusになかった機能を追加していく・Plusの開発は終わっていない」「開発者 ZZzzzzNN とアカウントページ」の説明文も確認する。
// ver.1.8.5: LICENSE と README のライセンスの節に、Pro 部分の著作権者として ZZzzzzNN を追加(MIT)。
// ver.1.8.4: @K_WolFy_ は toka-kun 本人の Scratch アカウント(ver.1.8.3 の「2人」を訂正)。ZZzzzzNN は Scratch が @ZZzzzzNN、GitHub が WakameTube-Pro。README に Minecraft の取得元の節。
// ファイルを読むだけの静的な確認(サーバーは起動しない)。
// 使い方: node readme-credits.js [ソースのパス。既定 ../src]
"use strict";
const path = require("path"), assert = require("assert"), fs = require("fs");
const SRC = path.resolve(process.argv[2] || "../src");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); };

const readme = fs.readFileSync(path.join(SRC, "README.md"), "utf8");

ok(readme.includes("わかめtube Proのレポジトリは[こちら](https://github.com/WakameTube-Pro/wakameTube-Pro)"),
  "紹介文に、わかめtube Pro自身のレポジトリへのリンクがある");
// 元からあった2つのリポジトリ案内(わかめtube・わかめtube Plus)は、消さずに残している
ok(readme.includes("わかめtubeのレポジトリは[こちら](https://github.com/wakame02/wkt)"), "わかめtubeのレポジトリの案内はそのまま残っている");
ok(readme.includes("わかめtube Plusのレポジトリは[こちら](https://github.com/toka-kun/wkt-Plus)"), "わかめtube Plusのレポジトリの案内はそのまま残っている");

ok(readme.includes("Claude"), "紹介文かクレジットのどこかにClaudeの記載がある");
ok(/^- Claude \(Anthropic\)$/m.test(readme), "クレジット一覧に Claude (Anthropic) の行がある");

// クレジット一覧の既存メンバーは、誰も削られていない(名前の存在確認)
for (const who of ["wakame02", "toka-kun", "siawaseok3", "yuzubb", "Xerox-Pro", "mino-hobby-pro", "yuto1106110", "senninsugar", "YKI-539", "Hikari_5544-1"]) {
  ok(readme.includes(who), "既存のクレジット対象者が残っている: " + who);
}

// クレジットのセクション見出しと区切り線は壊れていない
ok(readme.includes("# 👥 クレジット"), "クレジットの見出しはそのまま");
ok(/Claude \(Anthropic\)[\s\S]{0,80}\n\n---\n\n# 📄 ライセンス/.test(readme), "Claudeの行の後、ライセンスの節へ正しくつながっている");


// --- ver.1.8.2: 説明文(README・package.json・ヘルプ) ---
const ACCOUNT = "https://github.com/WakameTube-Pro", REPO = "https://github.com/WakameTube-Pro/wakameTube-Pro";
const intro = readme.slice(readme.indexOf("# わかめtube Proへようこそ！"), readme.indexOf("## Unforkのお知らせ"));
ok(intro.length > 50, "紹介文(「ようこそ」〜「Unforkのお知らせ」)を取り出せる");
ok(intro.includes("ZZzzzzNN") && intro.includes("(" + ACCOUNT + ")"), "紹介文に、開発者(ZZzzzzNN)とアカウントページがある");
ok(intro.includes("わかめtube Plus にはなかった機能を追加"), "紹介文に、「Plusになかった機能を追加していく」と書いてある");
ok(intro.includes("わかめtube Plus の開発は終わっていません"), "紹介文に、Plusの開発は終わっていないと書いてある");
ok(!/わかめtube Plus[^\n]{0,20}(開発は?終了|開発を終了)/.test(intro), "紹介文が、Plusを「開発終了」と書いていない(終了と書くのは元のわかめtubeだけ)");
ok(intro.includes("わかめtube Proのアカウントページは[こちら](" + ACCOUNT + ")"), "リンク一覧に、アカウントページがある");
ok(intro.includes("[@toka-kun](https://github.com/toka-kun)") && intro.includes("Claude"), "元の説明(toka-kunの改良・Claudeでの拡張)は残っている");
ok(/- ZZzzzzNN（\[WakameTube-Pro\]\(https:\/\/github\.com\/WakameTube-Pro\)）\n  - わかめtube Pro 開発/.test(readme), "クレジットに、ZZzzzzNN(わかめtube Pro 開発)がある");
ok(/ver\.1\.8\.2\*\* 説明文を更新/.test(readme), "更新履歴に ver.1.8.2 がある");

const license = fs.readFileSync(path.join(SRC, "LICENSE"), "utf8");
const pkg = JSON.parse(fs.readFileSync(path.join(SRC, "package.json"), "utf8"));
ok(pkg.description !== "wakame" && pkg.description.includes("わかめtube Pro") && pkg.description.includes("わかめtube Plus"), "package.json の description を更新した");
ok(pkg.homepage === REPO, "package.json の homepage は Pro のリポジトリ");
ok(pkg.repository && pkg.repository.url === "git+" + REPO + ".git", "package.json の repository は Pro のリポジトリ");
ok(pkg.version === "1.9.10", "package.json の version は 1.9.10");
ok(/ver\.1\.9\.1\*\* ①ライトモード/.test(readme) && /ver\.1\.9\.0\*\* 使いやすさ/.test(readme) && /ver\.1\.8\.8\*\* 動画を読み込めない/.test(readme) && /ver\.1\.8\.7\*\* 通信の暗号化/.test(readme) && readme.includes("# 🔒 通信の暗号化（HTTPS）"), "README に ver.1.8.7 の履歴と、通信の暗号化の節がある");
ok(fs.readFileSync(path.join(SRC, "views/blog/wkthelp.ejs"), "utf8").includes("<strong>ver.1.9.10</strong>"), "ヘルプの版の履歴に ver.1.9.10 がある");
ok(pkg.license === "MIT", "package.json の license は変わっていない");

const help = fs.readFileSync(path.join(SRC, "views/blog/wkthelp.ejs"), "utf8");
const faqBody = (title) => { const i = help.indexOf('<span class="faq-title">' + title + "</span>"); if (i < 0) return null; const j = help.indexOf('<div class="faq-item', i + 1); return help.slice(i, j < 0 ? undefined : j); };
const build = faqBody("わかめtube Proを作ってみたい");
ok(build && build.includes(REPO) && build.includes(ACCOUNT) && !build.includes("wkt-Plus"), "ヘルプ「作ってみたい」は Pro 自身のリポジトリ・アカウントを案内し、Plusのリポジトリを案内していない");
const diff = faqBody("わかめtube Plusとの違いは？");
ok(diff && diff.includes("Plus」にはなかった機能") && diff.includes("開発は終わっていません") && diff.includes("https://github.com/toka-kun/wkt-Plus"), "ヘルプに「Plusとの違いは？」があり、Plusの開発は続いていると書いてある");
const contact = faqBody("問い合わせがしたい");
ok(contact && contact.includes('https://scratch.mit.edu/users/ZZzzzzNN/') && contact.includes(ACCOUNT), "ヘルプの問い合わせに、ScratchとGitHubのアカウントがある");
ok(help.includes("<strong>ver.1.8.2</strong>"), "ヘルプの版の履歴に ver.1.8.2 がある");


// --- ver.1.8.4: @K_WolFy_ は toka-kun 本人の Scratch アカウント(ver.1.8.3 の「2人」は誤りだったので訂正) ---
ok(intro.includes("[@toka-kun](https://github.com/toka-kun)（Scratch: @K_WolFy_）が改良を加えた「わかめtube Plus」"), "紹介文: Plus の開発者は toka-kun(Scratch: @K_WolFy_)の1人");
ok(!intro.includes("と @K_WolFy_") && !/@K_WolFy_[^\n]{0,12}2人|2人[^\n]{0,12}@K_WolFy_/.test(readme), "紹介文・README に「toka-kun と @K_WolFy_ の2人」という書き方が残っていない");
ok(intro.includes("**ZZzzzzNN**（Scratch: @ZZzzzzNN／GitHub: [WakameTube-Pro](" + ACCOUNT + ")）"), "紹介文: ZZzzzzNN は Scratch が @ZZzzzzNN、GitHub が WakameTube-Pro");
const iW = readme.indexOf("- [@wakame02](https://github.com/wakame02)"), iT = readme.indexOf("- [@toka-kun](https://github.com/toka-kun)"), iZ = readme.indexOf("- ZZzzzzNN（[WakameTube-Pro]"), iS = readme.indexOf("- [@siawaseok3]");
ok(iW > 0 && iT > iW && iZ > iT && iS > iZ, "クレジットの並び: wakame02 → toka-kun → ZZzzzzNN → siawaseok3");
const tBlock = readme.slice(iT, iZ), zBlock = readme.slice(iZ, iS);
ok(/^- \[@toka-kun\]\(https:\/\/github\.com\/toka-kun\) ?\n  - わかめtube Plus 開発\n/.test(tBlock), "クレジット: toka-kun の「わかめtube Plus 開発」が残っている");
ok(tBlock.includes("\n  - Scratch: @K_WolFy_\n"), "クレジット: toka-kun の項目に「Scratch: @K_WolFy_」がある");
ok(!/^- @K_WolFy_/m.test(readme), "クレジット: @K_WolFy_ を、別の人としては載せていない");
ok(zBlock.includes("\n  - わかめtube Pro 開発") && zBlock.includes("\n  - Scratch: @ZZzzzzNN\n"), "クレジット: ZZzzzzNN の項目に「Scratch: @ZZzzzzNN」がある");
ok(/ver\.1\.8\.3\*\* 説明文を更新/.test(readme) && !/ver\.1\.8\.3\*\*[^\n]*2人/.test(readme), "更新履歴: ver.1.8.3 の行から、誤り(2人)が消えている");
ok(/ver\.1\.8\.4\*\* ゲーム「Minecraft HTML Edition」/.test(readme) && readme.includes("ver.1.8.3 の「2人」は誤り"), "更新履歴: ver.1.8.4(Minecraft の取得元・説明文の訂正)がある");
ok(diff && diff.includes("開発者は toka-kun さんです。Scratch のアカウントは @K_WolFy_ です") && !diff.includes("さんと @K_WolFy_"), "ヘルプ「Plusとの違いは？」: 開発者は toka-kun さん(Scratch は @K_WolFy_)");
ok(help.includes("<strong>ver.1.8.4</strong>") && !/<strong>ver\.1\.8\.3<\/strong>[^\n]*2人/.test(help), "ヘルプの版の履歴: ver.1.8.4 がある・ver.1.8.3 に誤りが残っていない");
ok(license.includes("Copyright (c) 2026 toka-kun") && license.includes("Copyright (c) wakame02"), "LICENSE の著作権者の表記は変えていない(依頼の範囲外)");

// --- ver.1.8.4: README の「Minecraft HTML Edition の取得元」の節 ---
const mc = readme.slice(readme.indexOf("# 🎮 Minecraft HTML Edition の取得元"), readme.indexOf("# 💬 チャット（任意）"));
ok(mc.length > 100, "README に Minecraft の節がある(チャットの節の前)");
ok(mc.includes("https://github.com/WakameTube-Pro/MINECRAFT-HTML_Edition") && mc.includes("main ブランチ直下の `index.html`"), "Minecraft の節: 取得元(リポジトリ・main の index.html)が書いてある");
ok(mc.includes("`MINECRAFT_SOURCE_URL`") && mc.includes("`MINECRAFT_SOURCE`") && mc.includes("`X-Minecraft-Source`"), "Minecraft の節: 環境変数2つと X-Minecraft-Source が書いてある");
ok(mc.includes("views/game/games/minecraft.html") && mc.includes("書き込める人は、このサイトで動くコードを書けます"), "Minecraft の節: 同梱ファイルへの切り替えと、書き込み権限の注意が書いてある");


// --- ver.1.8.5: ライセンス(LICENSE・README)に ZZzzzzNN を追加 ---
const MIT_START = license.indexOf("MIT License (for modifications)"), MIT_END = license.indexOf("Permission is hereby granted");
ok(MIT_START > 0 && MIT_END > MIT_START, "LICENSE の MIT の著作権表示の部分を取り出せる");
const mitHead = license.slice(MIT_START, MIT_END);
ok(/Copyright \(c\) 2026 toka-kun\nCopyright \(c\) 2026 ZZzzzzNN\n/.test(mitHead), "LICENSE の MIT: toka-kun の次の行に「Copyright (c) 2026 ZZzzzzNN」がある");
ok(license.includes("All modifications and new contributions of toka-kun and of ZZzzzzNN are licensed under the MIT License."), "LICENSE の「Modifications and New Contributions」に、ZZzzzzNN の分も MIT と書いてある");
ok(license.includes("Copyright (c) wakame02") && license.includes("Creative Commons Attribution 4.0 International (CC BY 4.0)"), "LICENSE: 元の作品(wakame02・CC BY 4.0)の表記は、そのまま");
const gustAt = license.indexOf("## Third-Party Component: GUST (GNU AGPLv3)");
ok(gustAt > 0 && require("crypto").createHash("sha1").update(license.slice(gustAt)).digest("hex") === "2894831db1562b532b9013012c715dcc1e88f2f2", "LICENSE: GUST(AGPLv3)の節と全文は、1文字も変えていない");
const licSec = readme.slice(readme.indexOf("# 📄 ライセンス"));
ok(licSec.includes("- **追加・改変されたプログラム部分（わかめtube Pro）**\n  - [MIT License](https://opensource.org/licenses/MIT)\n  - Copyright (c) 2026 ZZzzzzNN"), "README のライセンスの節に、わかめtube Pro 部分(MIT・ZZzzzzNN)がある");
ok(licSec.includes("Copyright (c) 2026 toka-kun") && licSec.includes("Copyright (c) wakame02"), "README のライセンスの節: toka-kun・wakame02 の表記は、そのまま");
ok(/ver\.1\.8\.5\*\* ホーム下部の「更新確認用」/.test(readme), "README の更新履歴に ver.1.8.5 がある");
ok(help.includes("<strong>ver.1.8.5</strong>"), "ヘルプの版の履歴に ver.1.8.5 がある");


// --- ver.1.8.6 ---
ok(/ver\.1\.8\.6\*\* 点検で見つかった点の修正/.test(readme) && readme.includes("`npm audit` の指摘は0件に") && readme.includes("最大10分 → 最大15分"), "README の更新履歴に ver.1.8.6 がある");
ok(help.includes("<strong>ver.1.8.6</strong>") && help.includes("同じ回線から10分に30回まちがえると"), "ヘルプの版の履歴に ver.1.8.6 がある");
ok(readme.includes("**最大15分ほど**で反映されます") && !readme.includes("最大10分ほどで反映"), "README の Minecraft の節: 反映は最大15分(最大10分とは書いていない)");

console.log("readme-credits OK " + n);
