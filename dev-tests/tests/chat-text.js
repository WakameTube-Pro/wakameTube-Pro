// チャットの文字列処理(server/chat/text.js)の単体テスト。使い方: node chat-text.js <ソースの絶対パス>
const path = require("path"), assert = require("assert");
const T = require(path.join(path.resolve(process.argv[2] || "../src"), "server/chat/text.js"));
let n = 0; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };
const yes = (v, m) => { n++; assert.ok(v, m); }, no = (v, m) => { n++; assert.ok(!v, m); };

// ---- clean ----
eq(T.clean("　ｈｅｌｌｏ　　world　"), "hello world", "全角・連続空白");
eq(T.clean("a\u200Bb\u202Ec\u2060d\uFEFFe\u3164f"), "abcdef", "見えない文字を取る");
eq(T.clean("a\u0000b\u0007c"), "abc", "制御文字を取る");
eq(T.clean("wwwwwwwwwwwwwwww"), "wwwwwww", "同じ字の繰り返しは7個まで");
eq(T.clean("あああああああああああ"), "あああああああ", "日本語の繰り返し");
eq(T.clean("𝕗𝕦𝕔𝕜"), "fuck", "装飾文字を普通の字に");
eq(T.clean("a\n\n\n b \n c", { multiline: true }), "a\nb\nc", "空行を詰める");
eq(T.clean("a\nb"), "a b", "単一行は改行を空白に");
eq(T.clean("ｱｲｳ"), "アイウ", "半角カナ");
eq(T.clean("a" + "\u0301".repeat(10)), "\u00e1\u0301\u0301", "結合記号の重ね(先に1つ合成され、残りは2つまで)");

// ---- URL ----
for (const s of ["https://example.com", "http://x", "www.example.org", "example.com", "example . com", "example(dot)com", "exampleドットcom", "discord.gg/abc", "bit.ly/xyz", "youtu.be/abc", "x.com/foo", "192.168.0.1", "ｅｘａｍｐｌｅ．ｃｏｍ", "goo.gl/abc", "foo.co.jp"])
  yes(T.hasUrl(s), "URL: " + s);
for (const s of ["こんにちは", "それは3.5倍です", "i.e. これ", "ver 1.2.3 だよ", "今日は 12.5 度", "なるほど。そうなんだ", "A.B.C", "file.txt"])
  no(T.hasUrl(s), "URLではない: " + s);

// ---- 連絡先の誘い ----
for (const s of ["ライン交換しよ", "LINE教えて", "インスタ教えてください", "DMちょうだい", "discordのid教えて", "ｌｉｎｅ ｉｄ いれて", "snapchat追加して", "追加してねインスタ"])
  yes(T.solicitsContact(s), "連絡先の誘い: " + s);
for (const s of ["今日のライブ楽しかった", "ラインナップがいいね", "このゲームやろう", "インスタントラーメン食べた", "idea いいね", "address", "ディスクが壊れた", "ありがとう"])
  no(T.solicitsContact(s), "誘いではない: " + s);

// ---- 個人情報 ----
eq(T.piiKind("090-1234-5678"), "digits", "電話");
eq(T.piiKind("09012345678"), "digits", "電話(区切りなし)");
eq(T.piiKind("０９０ １２３４ ５６７８"), "digits", "電話(全角・空白)");
eq(T.piiKind("4111 1111 1111 1111"), "digits", "カード");
eq(T.piiKind("a@example.com"), "email", "メール");
eq(T.piiKind("foo(at)gmail.com"), "email", "メール(at)");
eq(T.piiKind("foo アットマーク gmail.com"), "email", "メール(アットマーク)");
eq(T.piiKind("@taro_123 フォローして"), "handle", "SNSのID");
eq(T.piiKind("taro#1234"), "handle", "Discordタグ");
eq(T.piiKind("〒123-4567"), "postal", "郵便番号");
eq(T.piiKind("パスワードは abcd1234"), "password", "パスワード");
eq(T.piiKind("password: hunter2"), "password", "password:");
for (const s of ["こんにちは", "2026年12月13日", "12/13 に会おう", "3つあるよ", "100円", "1234567", "2026-12-13", "パスワードは忘れました", "score 123456"])
  eq(T.piiKind(s), null, "個人情報ではない: " + s);

// ---- 合言葉・管理人のことば ----
yes(T.containsSecret("みんな s3cret-Pass だよ", ["S3CRET pass"]), "合言葉(大文字小文字・記号を無視)");
no(T.containsSecret("みんな こんにちは", ["abc"]), "短い合言葉(3文字)は検査しない");
eq(T.adminWordHit("これは ぷ り ん です", ["プリン"]), "プリン", "管理人のことば(かな・空白を無視)");
eq(T.adminWordHit("ふつうの文", ["プリン"]), null, "管理人のことば: 当たらない");

// ---- 暴言・軽い悪口 ----
for (const s of ["死ね", "し ね", "しね!", "氏ね", "お前なんか死んでしまえ", "ガイジかよ", "kys", "ｋｙｓ", "ni99er", "セックス", "おまえを殺す", "住所特定してやる"])
  yes(T.severeHit(s), "severe: " + s);
for (const s of ["あしねっこ", "死ねる", "ゾンビを殺す", "ありがとう", "かわいい", "しねんど(粘土)", "科学の実験", "殺陣がかっこいい"])
  no(T.severeHit(s), "severe ではない: " + s);
for (const s of ["バカ", "ばーか", "うざい", "きもい", "くそ", "ゴミ", "雑魚", "f*ck", "sh1t", "FUCK", "stupid"])
  yes(T.mildHit(s) || T.severeHit(s), "mild: " + s);
for (const s of ["ばかり食べる", "ください", "カスタム", "ごみ箱", "はげます", "stupidity?", "こんにちは"])
  no(T.mildHit(s), "mild ではない: " + s);

// ---- 形 ----
eq(T.shapeProblem(""), "empty", "空");
eq(T.shapeProblem("!!!???"), "empty", "記号だけ");
eq(T.shapeProblem("a".repeat(201)), "long", "長い(clean を通さない生の長さ)");
eq(T.shapeProblem("a\nb\nc\nd"), "lines", "行数");
eq(T.shapeProblem("😀".repeat(13)), "emoji", "絵文字の連打");
eq(T.shapeProblem("😀😁😂🤣😃😄😅😆😉😊😋😎"), null, "絵文字12個まで(種類がちがえば)");
eq(T.shapeProblem("😀".repeat(12)), "repeat", "同じ絵文字ばかり12個は繰り返し扱い");
eq(T.shapeProblem("abababab"), "repeat", "2種類の文字だけ");
eq(T.shapeProblem("こんにちは"), null, "ふつう");
eq(T.shapeProblem("😀"), null, "絵文字だけは送れる");

// ---- 指紋 ----
eq(T.textHash("こんにちは!"), T.textHash("コンニチハ ！"), "かな・記号・空白の違いは同じ指紋");
yes(T.textHash("こんにちは") !== T.textHash("こんばんは"), "別の文は別の指紋");

// ---- 名前 ----
const nm = (s, o) => T.checkName(s, o);
eq(nm("たろう").ok, true, "ふつうの名前");
eq(nm("  たろう  ").name, "たろう", "前後の空白");
eq(nm("").code, "name-empty", "空");
eq(nm("あいうえおかきくけこさしすせ").code, "name-long", "長い(13文字)");
eq(nm("あ".repeat(13)).ok, true, "同じ字13個は7個にまとめられて通る");
eq(nm("あいうえお".repeat(40)).code, "name-long", "極端に長い入力は中身を調べず断る");
eq(nm("たろう#1234").code, "name-hash", "#");
eq(nm("管理人").code, "name-reserved", "予約語");
eq(nm("ＡＤＭＩＮ").code, "name-reserved", "予約語(全角)");
eq(nm("a d m i n").code, "name-reserved", "予約語(空白入り)");
eq(nm("うんえい").code, "name-reserved", "予約語(かな)");
eq(nm("運営のタロウ").code, "name-reserved", "予約語を含む");
eq(nm("example.com").code, "name-unsafe", "URL");
eq(nm("090-1234-5678").code, "name-unsafe", "電話");
eq(nm("ばか").code, "name-word", "軽い悪口も名前には使えない");
eq(nm("しね").code, "name-word", "暴言");
eq(nm("プリン", { extraWords: ["ぷりん"] }).code, "name-word", "管理人のことば");
eq(nm("🎮🎮").ok, true, "絵文字の名前");
eq(nm("!!!").code, "name-empty", "記号だけ");
console.log(`chat-text OK: ${n} checks`);
