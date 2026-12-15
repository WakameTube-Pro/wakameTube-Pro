"use strict";
// チャットの荒れ防止に使う「ことば」の一覧。
//
//   severe … 送れない。警告1回(strike)として数える。暴言・脅し・差別語・性的なことばなど。
//   mild   … 送れるが「言い方、だいじょうぶ？」と一度確認する。荒れ度(heat)に数える。軽い悪口や乱暴な言い方。
//   reservedNames … 名前には使えない(運営・管理人になりすます名前)。
//
// 判定の前に、文字を NFKC でそろえ、カタカナをひらがなに直してある(text.js の foldKana)。
// だから「バカ」も「ばか」も、全角・半角の英字も、同じ書き方として照合される。
// 「し ね」「し.ね」のように1〜2文字ぶんの区切りを挟んだ書き方も、同じものとして扱う。
//
// 短いことばは「別のことばの一部」に当たりやすい(例: 「ください」の中の「ださい」)。
// そういうものは境界(前後が文字・数字でない)を付けて、誤検出を避けている。
// 見逃しは、通報・管理人の削除・自動の「ゆっくりモード」で補う。完全には防げない。

const SEP = "[\\s\\p{P}\\p{S}ー]{0,2}";
const L = "[\\p{L}\\p{N}]";
const B = `(?<!${L})`; // 直前が文字・数字でない
const A = `(?!${L})`; // 直後が文字・数字でない

const esc = (c) => c.replace(/[.*+?^${}()|[\]\\\/-]/g, "\\$&");
// 「死ね」→ 死[区切り]ね のように、1〜2文字の区切りを許す
const spaced = (word) => [...word].map(esc).join(SEP);
// 照合する文章と同じ規則(カタカナ→ひらがな、小さい「っゃゅょぁぃぅぇぉ」→大きい字)で、パターン側の字も直してから正規表現にする
const SMALL = { "ぁ": "あ", "ぃ": "い", "ぅ": "う", "ぇ": "え", "ぉ": "お", "っ": "つ", "ゃ": "や", "ゅ": "ゆ", "ょ": "よ", "ゎ": "わ" };
function foldKana(s) {
    return String(s)
        .replace(/[\u30A1-\u30F6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
        .replace(/[ぁぃぅぇぉっゃゅょゎ]/g, (c) => SMALL[c]);
}
const re = (src) => new RegExp(foldKana(src), "iu");

// 例: bounded("しね", "(?:[よぞやば]|" + A + ")")
const bounded = (word, tail = A) => `${B}${spaced(word)}${tail}`;

const severe = [
    // 「死ね」系。「死ねる」「死ねない」は対象外
    { id: "die", re: re(`${spaced("死ね")}(?![るなっ])|${spaced("氏ね")}(?![るなっ])|${bounded("しね", `(?:[よぞやば]|${A})`)}`) },
    // 脅し
    { id: "kill", re: re(`${spaced("殺すぞ")}|${spaced("殺してやる")}|${spaced("ぶっ殺")}|${spaced("ぶち殺")}|${spaced("ころすぞ")}|${spaced("殺すわ")}|${spaced("殺しにいく")}|${spaced("殺しに行く")}|(?:おまえ|お前|てめえ|てめー|きさま|貴様|こいつ|あいつ)[をは]?${SEP}(?:殺|ころ)`) },
    // 「死んで」「消えて」などの押し付け
    { id: "wish-death", re: re(`${spaced("自殺しろ")}|${spaced("じさつしろ")}|${spaced("死んでしまえ")}|${spaced("しんでしまえ")}|${spaced("死んでくれ")}|${spaced("しんでくれ")}|死んで(?:ください|下さい|こい)|${spaced("くたばれ")}|${spaced("消えろ")}|${spaced("きえろ")}|${spaced("失せろ")}|${spaced("うせろ")}|${spaced("飛び降りろ")}|${spaced("とびおりろ")}|生きてる価値(?:なし|ない|無い)`) },
    // 差別語・人を傷つけるあだ名
    { id: "slur", re: re(`${spaced("ガイジ")}|${spaced("がいじ")}|${spaced("池沼")}|${spaced("きちがい")}|${spaced("基地外")}|${spaced("気違い")}|${spaced("めくら")}|${spaced("つんぼ")}|${spaced("ちゃんころ")}|${spaced("ジャップ")}|${spaced("くろんぼ")}|${B}nigg(?:er|a)s?${A}|${B}fagg?ots?${A}|${B}chinks?${A}|${B}retard(?:ed|s)?${A}|${B}kys${A}|kill${SEP}your${SEP}self`) },
    // 性的なことば(年齢を問わず使える場にしたいので送れない)
    { id: "sexual", re: re(`${spaced("ちんこ")}|${spaced("ちんぽ")}|${spaced("まんこ")}|${spaced("セックス")}|${spaced("せっくす")}|${spaced("レイプ")}|${spaced("れいぷ")}|${spaced("強姦")}|${spaced("オナニー")}|${spaced("おなにー")}|${spaced("アナル")}|${spaced("フェラ")}|${spaced("中出し")}|${spaced("なかだし")}|${B}porn(?:o|hub)?${A}|${B}pussy${A}|${B}cunt${A}|${B}blowjob${A}|${B}rape(?:d|s)?${A}`) },
    // 個人をさらす・特定する脅し
    { id: "doxx", re: re(`(?:住所|自宅|学校|本名|顔)[をが]?${SEP}(?:特定|晒|さら)|特定してやる|晒してやる|さらしてやる|${B}凸${SEP}(?:る|してやる)`) },
];

const mild = [
    { id: "baka", re: re(`${spaced("ばか")}(?!り)|${spaced("馬鹿")}|${spaced("あほ")}|${spaced("阿呆")}|${spaced("まぬけ")}|${spaced("間抜け")}|${spaced("無能")}`) },
    { id: "uzai", re: re(`${spaced("うざい")}|${spaced("うぜえ")}|${spaced("うぜー")}|${spaced("きもい")}|${spaced("きしょい")}|${spaced("きしょ")}${A}|${spaced("だまれ")}|${spaced("黙れ")}`) },
    { id: "kuso", re: re(`${spaced("くそ")}|${spaced("糞")}|${B}${spaced("ごみ")}${A}|${B}${spaced("かす")}${A}|${B}${spaced("ださい")}`) },
    { id: "look", re: re(`${B}${spaced("ぶす")}${A}|${B}${spaced("でぶ")}${A}|${B}${spaced("はげ")}${A}|${B}${spaced("ちび")}${A}`) },
    { id: "zako", re: re(`${spaced("ざこ")}|${spaced("雑魚")}|${spaced("ざぁこ")}|${spaced("のろま")}`) },
    { id: "en", re: re(`${B}f+u+c+k+(?:ing|er|ed)?${A}|${B}fck${A}|${B}f[*#@$%._-]{1,2}c?k${A}|${B}sh[i1]+t${A}|${B}sh[*#@$%._-]{1,2}t${A}|${B}b[i1]tch(?:es)?${A}|${B}b[*#@$%._-]{1,2}tch${A}|${B}asshole${A}|${B}stfu${A}|${B}idiots?${A}|${B}stupid${A}|${B}loser${A}|${B}moron${A}|${B}dumb${A}`) },
];

// 名前に使えない(なりすまし防止)。照合は fold 後(小文字・かな統一・記号なし)の部分一致。
const reservedNames = [
    "管理人", "管理者", "運営", "うんえい", "モデレータ", "もでれーた", "もでれた", "admin", "administrator",
    "moderator", "system", "しすてむ", "staff", "すたっふ", "公式", "こうしき", "official", "owner", "おーなー",
    "サイト運営", "わかめtube運営", "わかめtube Pro運営", "pro運営",
];

module.exports = { severe, mild, reservedNames, foldKana, SEP, B, A, L };
