// 音声の言語分け (server/audio-lang.js) と、getYouTube を通したときの結果を確認する。外部通信なし。
// 使い方: node audio-lang.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), assert = require("assert");
const root = path.resolve(process.argv[2] || "../run");
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); process.stdout.write("  ✓ " + m + "\n"); };
const { groupAudio } = require(path.join(root, "server/audio-lang.js"));
const u = (id, xtags) => `https://x.googlevideo.com/videoplayback?itag=${id}` + (xtags ? "&xtags=" + encodeURIComponent(xtags) : "");
const a = (id, xtags, name = "130kbps") => ({ url: u(id, xtags), name, container: "webm" });

const single = [a(1), a(2, "drc=1")];
ok(groupAudio(single) === single, "言語が1つ(分からない)なら、何も変えない");
const one = [a(1, "acont=original:lang=ja"), a(2, "acont=original:lang=ja")];
ok(groupAudio(one) === one, "言語が1つなら、何も変えない");

const r = groupAudio([a(1, "acont=dubbed-auto:lang=en-US"), a(2, "acont=dubbed:lang=ja"), a(3, "acont=original:lang=it", "50kbps"), a(4), a(5, "acont=original:lang=it", "130kbps")]);
ok(JSON.stringify(r.map((x) => x.group)) === JSON.stringify(["イタリア語（オリジナル）", "イタリア語（オリジナル）", "日本語（吹き替え）", "アメリカ英語（自動吹き替え）", "言語不明"]), "オリジナル → 日本語 → その他 → 不明の順にまとまる");
ok(r[0].name === "イタリア語（オリジナル） 50kbps" && r[1].name.endsWith("130kbps"), "名前に言語が付き、同じ言語の中の順番は変わらない");

const rapid = groupAudio([
    { url: "https://x/1", name: "English - 130kbps", track: "English", isDefault: false },
    { url: "https://x/2", name: "French - 130kbps", track: "French", isDefault: true },
]);
ok(rapid[0].group === "French" && rapid[0].name === "French 130kbps", "URL に言語が無いときは RapidAPI の言語名を使い、既定の音声が先頭");
ok(groupAudio([{ url: "こわれたURL", name: "x" }]).length === 1 && groupAudio([]).length === 0, "URL でないもの・空でも落ちない");

// 実際の取得の入口を通す (RapidAPI の応答を偽物にする)
(async () => {
    process.env.RAPIDAPI_KEY_DEFAULT = "test";
    const out = console.log; console.log = () => {};
    const axios = require(require.resolve("axios", { paths: [root] }));
    const f = (id, mimeType, xtags) => ({ url: u(id, xtags), mimeType, width: 640, height: 360, fps: 30, bitrate: 130000 });
    axios.get = async () => ({ data: { formats: [f(18, "video/mp4")], adaptiveFormats: [f(251, "audio/webm", "acont=dubbed:lang=de"), f(140, "audio/mp4", "acont=original:lang=en")] } });
    const res = await require(path.join(root, "server/wakame.js")).getYouTube("AAAAAAAAAAA", "rapidapi");
    console.log = out;
    ok(JSON.stringify(res.audioUrls.map((x) => x.group)) === JSON.stringify(["英語（オリジナル）", "ドイツ語（吹き替え）"]), "getYouTube の結果にも、言語の分類が付く");
    console.log("audio-lang OK " + n);
    process.exit(0);
})().catch((e) => { process.stderr.write("NG: " + e.stack + "\n"); process.exit(1); });
