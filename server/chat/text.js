"use strict";
// チャットの文字列処理。すべて副作用の無い関数(テストしやすいように、保存先や時計には触れない)。
const crypto = require("crypto");
const { severe, mild, reservedNames, foldKana } = require("./words.js");

// ---- 文字のそろえ方 ----------------------------------------------------------

// 見えない文字(ゼロ幅・向きの制御・フィラー)。これでことばを区切って検査をすり抜ける手口を防ぐ
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u00AD\u180E\u061C\u034F\u115F\u1160\u3164\uFFA0]/g;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

// 表示用に整える。NFKC で全角英数・半角カナ・装飾文字(𝕗𝕦𝕔𝕜 など)を普通の字にそろえ、
// 見えない文字と制御文字を取り、空白・改行・同じ字の繰り返しをつめる。
function clean(input, { multiline = false } = {}) {
    let s = String(input ?? "");
    s = s.normalize("NFKC").replace(INVISIBLE, "").replace(CONTROL, "");
    s = s.replace(/\r\n?/g, "\n").replace(/\t/g, " ");
    if (!multiline) s = s.replace(/\n+/g, " ");
    s = s.replace(/[ \u00a0]+/g, " ");
    s = s.split("\n").map((l) => l.trim()).join("\n").replace(/\n{2,}/g, "\n").trim();
    s = s.replace(/(\p{M}{2})\p{M}+/gu, "$1"); // 結合記号を重ねた「文字化け風」は2つまで
    s = s.replace(/(.)\1{7,}/gsu, (m, c) => c.repeat(7)); // 「wwwwwwwwwwww」→7個まで
    return s;
}

// ことば照合用: 小文字・カタカナ→ひらがな・小さい字→大きい字(記号や空白は残す)
function kana(s) {
    return foldKana(clean(s, { multiline: true }).toLowerCase());
}

// 「0→o」「@→a」のような読み替え(英語の伏せ字の見破り用)
const LEET = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "9": "g", "@": "a", "$": "s", "!": "i" };
function leet(s) {
    return s.replace(/[01345789@$!]/g, (c) => LEET[c]);
}

// 記号・空白も全部取る(管理人が足したことば、合言葉の照合用)
function squash(s) {
    return kana(s).replace(/[\s\p{P}\p{S}\p{Z}ー]/gu, "");
}

const codePoints = (s) => [...String(s)].length;

// ---- 内容の検査 ------------------------------------------------------------

const TLD = "com|net|org|jp|co|io|gg|me|tv|xyz|dev|app|info|ly|to|cc|ru|cn|ink|link|click|top|site|online|store|shop|fun|club|vip|live|page|run|us|uk|de|fr|kr|tk|ml|ga|cf|gq|ws|biz|be|gl|sh|ai|so|pw|su";

// URL・ドメイン・IPアドレス。「example(dot)com」「example ドット com」のような書き方も見る
function hasUrl(text) {
    const t = clean(text, { multiline: true })
        .toLowerCase()
        .replace(/\s*[(\[（]\s*dot\s*[)\]）]\s*/g, ".")
        .replace(/\s*(?:ドット|どっと)\s*/g, ".")
        .replace(/\s*\.\s*/g, ".");
    if (/(?:https?|ftp|ws)s?:\/\/|(?<![a-z0-9])www\./.test(t)) return true;
    if (new RegExp(`(?<![a-z0-9])[a-z0-9][a-z0-9-]*\\.(?:${TLD})(?![a-z])`).test(t)) return true;
    if (/(?<!\d)\d{1,3}(?:\.\d{1,3}){3}(?!\d)/.test(t)) return true;
    return false;
}

// 連絡先の交換への誘い(「ライン交換しよ」「インスタ教えて」「DMちょうだい」)。知らない人とのやり取りに誘導されるのを防ぐ
const SNS = "(?:らいん|line|いんすた|insta(?:gram)?|でぃすこ(?:ーど)?|discord|かかお(?:とーく)?|kakao(?:talk)?|snap(?:chat)?|すなつぷ(?:ちやつと)?|tiktok|てぃつくとつく|ついつた(?:ー)?|twitter|でぃーえむ|(?<![a-z])dm(?![a-z])|てれぐらむ|telegram|すかいぷ|skype|whatsapp|(?<![a-z])kik(?![a-z]))";
const ASK = "(?:こうかん|交換|おしえて|教えて|ついか|追加|ふぉろー|フォロー|あつど|(?<![a-z])add(?![a-z])|(?<![a-z])id(?![a-z])|あいでぃー|いれて|入れて|やろ|やらない|ちょうだい|ください|くれ(?:ない|る)?)";
const CONTACT_RE = new RegExp(foldKana(`${SNS}.{0,12}${ASK}|${ASK}.{0,12}${SNS}`), "iu"); // 照合する文章と同じ規則(かな統一)で、パターン側の字も直す
function solicitsContact(text) {
    return CONTACT_RE.test(kana(text).replace(/\s+/g, ""));
}

// 個人情報らしきもの。見つけた種類を返す(なければ null)
function piiKind(text) {
    const s = clean(text, { multiline: true });
    if (/[a-z0-9._%+-]+\s*(?:@|(?:\(|\[)at(?:\)|\])|あっとまーく|アットマーク)\s*[a-z0-9-]+(?:\.[a-z0-9-]+)+/i.test(s)) return "email";
    if (/(?<![a-z0-9_])@[a-z0-9_.]{3,}/i.test(s) || /[a-z0-9_]{2,}#\d{4}(?!\d)/i.test(s)) return "handle"; // SNS の ID・Discord のタグ
    if (/\d(?:[\s\-.]?\d){8,}/.test(s)) return "digits"; // 9桁以上の数字の並び(電話・カード・学籍番号など)
    if (/(?<!\d)\d{3}-\d{4}(?!\d)/.test(s)) return "postal"; // 郵便番号
    if (/(?:パスワード|ぱすわーど|password|passwd|暗証番号)\s*(?:[:=は]|\s+is\s+)\s*[A-Za-z0-9!@#$%^&*_.\-]{4,}/i.test(s)) return "password";
    return null;
}

// 合言葉(サイトのパスワード、管理人のパスワード)がそのまま書かれていないか
function containsSecret(text, secrets) {
    const t = squash(text);
    return secrets.some((v) => {
        const q = squash(v);
        return q.length >= 4 && t.includes(q);
    });
}

// 管理人が足したことば(記号・空白を取った形での部分一致)
function adminWordHit(text, words) {
    if (!words || !words.length) return null;
    const t = squash(text);
    for (const w of words) {
        const q = squash(w);
        if (q && t.includes(q)) return w;
    }
    return null;
}

function hit(list, text) {
    const a = kana(text);
    const b = leet(a);
    for (const w of list) if (w.re.test(a) || w.re.test(b)) return w.id;
    return null;
}
const severeHit = (text) => hit(severe, text);
const mildHit = (text) => hit(mild, text);

// 形の検査。問題があれば理由のコードを返す
function shapeProblem(text, { maxChars = 200, maxLines = 3 } = {}) {
    if (!text) return "empty";
    if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(text)) return "empty"; // 記号だけ
    if (codePoints(text) > maxChars) return "long";
    if (text.split("\n").length > maxLines) return "lines";
    const emoji = text.match(/\p{Extended_Pictographic}/gu);
    if (emoji && emoji.length > 12) return "emoji";
    if (codePoints(text) >= 8 && new Set([...text]).size <= 2) return "repeat";
    return null;
}

// 同じ内容の連投を見つけるための短い指紋(記号・空白・かなの違いを無視)
function textHash(text) {
    return crypto.createHash("sha1").update(squash(text)).digest("hex").slice(0, 16);
}

// ---- 名前 ------------------------------------------------------------------

const RESERVED = reservedNames.map((n) => squash(n));

// 名前を検査する。ok なら整えた名前を返す。reason は画面に出す説明
function checkName(raw, { maxChars = 12, extraWords = [] } = {}) {
    const tooLong = { ok: false, code: "name-long", reason: `名前は${maxChars}文字までです。` };
    if (codePoints(raw) > maxChars * 8) return tooLong; // 極端に長い入力は、中身を調べずに断る
    const name = clean(raw);
    if (!name) return { ok: false, code: "name-empty", reason: "名前を入力してください。" };
    if (name.includes("#")) return { ok: false, code: "name-hash", reason: "名前に「#」は使えません。" };
    if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(name)) return { ok: false, code: "name-empty", reason: "文字を入れてください。" };
    if (hasUrl(name) || solicitsContact(name) || piiKind(name)) return { ok: false, code: "name-unsafe", reason: "名前に、URL・連絡先・個人情報は入れられません。" };
    if (codePoints(name) > maxChars) return tooLong;
    const sq = squash(name);
    if (RESERVED.some((r) => r && sq.includes(r))) return { ok: false, code: "name-reserved", reason: "その名前は使えません(運営・管理人と間違えやすいため)。" };
    if (severeHit(name) || mildHit(name) || adminWordHit(name, extraWords)) return { ok: false, code: "name-word", reason: "その名前には、使えないことばが含まれています。" };
    return { ok: true, name };
}

module.exports = {
    clean, kana, leet, squash, codePoints,
    hasUrl, solicitsContact, piiKind, containsSecret, adminWordHit,
    severeHit, mildHit, shapeProblem, textHash, checkName,
};
