// 使いやすさの機能(ver.1.9.0)の、計算の部分の確認。ブラウザは使わない。
// 使い方: node comfort-unit.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), assert = require("assert");
const root = path.resolve(process.argv[2] || "../run");
let n = 0; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + "\n  実際: " + JSON.stringify(a) + "\n  期待: " + JSON.stringify(b)); };
const ok = (c, m) => { n++; assert.ok(c, m); };

// ---- 概要欄の時刻 ----
const { descriptionToHtml } = require(path.join(root, "server/description.js"));
const ts = (t) => descriptionToHtml(t, { timestamps: true });
const seeks = (html) => [...html.matchAll(/data-wkt-seek="(\d+)"/g)].map((m) => Number(m[1]));
eq(seeks(ts("0:30 はじまり\n1:05:09 おわり")), [30, 3909], "分:秒 と 時:分:秒");
eq(seeks(ts("12:34 と 59:59 と 0:00")), [754, 3599, 0], "ふつうの時刻");
eq(seeks(ts("16:9 と 10:30:45:12 と 1:2 と 5:60 と 1:60:00")), [], "時刻ではないもの(比・4つ区切り・1桁の秒・60秒以上)は、リンクにしない");
eq(seeks(ts("https://example.com/a/12:30 と https://example.com/x?t=1:30")), [], "URL の中の数字は、リンクにしない");
eq(seeks(ts("12:34-13:45 / (3:00)")), [754, 825, 180], "ハイフンやかっこの前後でもリンクにする");
ok(!descriptionToHtml("0:30 はじまり").includes("data-wkt-seek"), "指定が無いときは、今までどおり(リンクにしない)");
ok(!descriptionToHtml("0:30", {}).includes("data-wkt-seek"), "timestamps が無いときも、リンクにしない");
const evil = ts('<img src=x onerror=alert(1)> 1:23 "><script>1:00</script>');
ok(!/<img|<script/.test(evil) && seeks(evil).join() === "83,60", "HTML は文字として表示され、時刻のリンクだけが付く: " + evil);
ok(ts("1:23").includes('href="?t=83"'), "リンクを開けない環境では、?t= つきで開き直す");
ok(/^<a /.test(ts("0:30")) && ts("a\n0:30").includes("a<br><a "), "改行は <br> のまま");

// ---- ?t= (Edu・nocookie の開始位置) ----
const { startSeconds } = require(path.join(root, "server/start-time.js"));
eq([90, "90", "1m30s", "1h2m3s", "2m", "45s", " 30 ", "1H1M1S"].map(startSeconds), [90, 90, 90, 3723, 120, 45, 30, 3661], "読める形");
eq(["", "abc", "-5", "1.5", "99999999", "13h", "1x", null, undefined, "1m30", "s"].map(startSeconds), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "読めない・長すぎるものは 0");

// ---- プレーヤーの純粋な関数 ----
const P = require(path.join(root, "public/js/wkt-player.js"));
eq([P.clampSeek(30, 100), P.clampSeek(200, 100), P.clampSeek(30, NaN), P.clampSeek(30, 0), P.clampSeek(-1, 100), P.clampSeek("x", 100), P.clampSeek(null, 100)],
   [30, 99.5, 30, 30, null, null, 0], "移動先は、終わりの手前まで。読めなければ null (null は 0 秒)");
eq([P.shareUrl("https://a.example", "AAAAAAAAAAA", 42.9), P.shareUrl("https://a.example", "AAAAAAAAAAA", 0.5), P.shareUrl("https://a.example", "AAAAAAAAAAA", NaN)],
   ["https://a.example/wkt/watch/AAAAAAAAAAA?t=42", "https://a.example/wkt/watch/AAAAAAAAAAA", "https://a.example/wkt/watch/AAAAAAAAAAA"], "共有リンク");
eq(P.resumePoint(null, 100, "42"), 42, "共有リンクの位置で再生できる(既存の動き)");

// ---- 続きから見る ----
const R = require(path.join(root, "public/js/wkt-resume.js"));
const H = (id, title, extra) => Object.assign({ videoId: id, videoTitle: title, channelName: "ch" }, extra);
const history = [H("AAAAAAAAAA1", "新しい"), H("AAAAAAAAAA2", "古い"), H("AAAAAAAAAA3", "見終わり"), H("AAAAAAAAAA4", "先頭すぐ"), H("AAAAAAAAAA5", "履歴だけ"),
  H("AAAAAAAAAA1", "重複"), H("AAAAAAAAAA6", "再生リスト", { type: "playlist" }), { videoId: "短い", videoTitle: "不正なID" }, null, H("AAAAAAAAAA7", "位置の記録なし")];
const progress = { AAAAAAAAAA1: { t: 600, d: 1200, u: 2000 }, AAAAAAAAAA2: { t: 30, d: 300, u: 1000 }, AAAAAAAAAA3: { t: 295, d: 300, u: 3000 },
  AAAAAAAAAA4: { t: 3, d: 300, u: 4000 }, AAAAAAAAAA6: { t: 50, d: 300, u: 5000 }, 短い: { t: 50, d: 300, u: 6000 }, AAAAAAAAAA9: { t: 50, d: 300, u: 7000 } };
const got = R.pickResume(history, progress, 6);
eq(got.map((v) => v.videoId), ["AAAAAAAAAA1", "AAAAAAAAAA2"], "続きのある動画だけ、見た順(新しい順)。見終わり・先頭すぐ・履歴に無い・再生リスト・不正なIDは出さない");
eq([got[0].pct, got[0].t, got[0].d, got[0].title, got[1].pct], [50, 600, 1200, "新しい", 10], "進み具合(%)・位置・長さ・タイトル");
eq(R.pickResume(history, progress, 1).length, 1, "最大の本数");
eq([R.pickResume(null, progress), R.pickResume(history, null), R.pickResume([], {}), R.pickResume("x", 5)], [[], [], [], []], "データが壊れていても落ちない");
eq([R.clock(0), R.clock(59), R.clock(61), R.clock(3661), R.clock(NaN)], ["0:00", "0:59", "1:01", "1:01:01", "0:00"], "時間の表示");
console.log("comfort-unit OK " + n);
