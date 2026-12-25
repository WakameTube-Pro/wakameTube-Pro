// 映像と音声を合わせ続ける仕組み(public/js/wkt-avsync.js)の、計算の部分の確認。ブラウザは使わない。
// 使い方: node avsync-unit.js [実行用ディレクトリ。既定 ../run]
"use strict";
const path = require("path"), assert = require("assert");
const root = path.resolve(process.argv[2] || "../run");
const L = require(path.join(root, "public/js/wkt-avsync.js"));
let n = 0; const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + "\n  実際: " + JSON.stringify(a) + "\n  期待: " + JSON.stringify(b)); };
const close = (a, b, m) => { n++; assert.ok(Math.abs(a - b) < 1e-9, m + ` (${a} vs ${b})`); };

const { plan, CFG } = L;
eq(plan(0, 1).kind, "ok", "ずれなし");
eq([plan(0.03, 1).kind, plan(-0.03, 1).kind], ["ok", "ok"], "0.03秒までは直さない(耳では分からない)");
eq([plan(0.031, 1).kind, plan(-0.031, 1).kind, plan(0.2, 1).kind, plan(-0.2, 1).kind], ["nudge", "nudge", "nudge", "nudge"], "0.03〜0.2秒は、速さで少しずつ追いつかせる(音は飛ばさない)");
eq([plan(0.201, 1).kind, plan(-0.201, 1).kind, plan(5, 1).kind, plan(-60, 1).kind], ["seek", "seek", "seek", "seek"], "0.2秒より大きいときは、位置を合わせ直す");
eq(plan(NaN, 1).kind, "none", "測れないときは何もしない");
eq(plan(Infinity, 1).kind, "none", "無限大も何もしない");
// 向き: 音声が先(ドリフトが正)なら遅く、音声が遅れて(負)なら速く
const ok = (c, m) => { n++; assert.ok(c, m); };
ok(plan(0.1, 1).rate < 1, "音声が先に進んでいるときは、音声を遅くする");
ok(plan(-0.1, 1).rate > 1, "音声が遅れているときは、音声を速くする");
close(plan(0.1, 1).rate, 1 - 0.1 * CFG.GAIN, "速さの変え方は、ずれに比例する");
ok(plan(0.2, 1).rate >= 1 - CFG.MAX_NUDGE - 1e-9 && plan(-0.2, 1).rate <= 1 + CFG.MAX_NUDGE + 1e-9, "速さを変える割合は、最大でも ±" + CFG.MAX_NUDGE * 100 + "%");
close(plan(0.1, 1.5).rate, 1.5 * (1 - 0.1 * CFG.GAIN), "再生速度が 1.5倍のときは、それを基準にする");
eq(plan(0.5, 1.25).rate, 1.25, "位置を合わせ直すときは、速さは元の再生速度に戻す");
// 追いつく速さ: 0.1秒のずれが、数秒で消える(速さの差 × 時間 = ずれ)
const closing = (d) => Math.abs(d) * CFG.GAIN; // 1秒あたり縮まる秒数
ok(0.1 / closing(0.1) < 3, "0.1秒のずれは、数秒で消える");

// ---- 「合わせ直しが続く」の判定 ----
const T = (c = 3, w = 30000, q = 120000) => new L.UnstableTracker(c, w, q);
let t = T();
eq([0, 5000, 10000].map((x) => t.note(x)), [false, false, true], "30秒に3回で「続いている」");
t = T(); eq([0, 20000, 40000, 60000, 80000].map((x) => t.note(x)), [false, false, false, false, false], "間があいていれば、続いているとは言わない");
t = T(); eq([0, 1000, 2000, 3000, 4000, 5000, 6000].map((x) => t.note(x)), [false, false, true, false, false, false, false], "一度知らせたら、しばらくは知らせない");
t = T(); t.note(0); t.note(1); t.note(2);
eq([t.note(200000), t.note(200001), t.note(200002)], [false, false, true], "十分たてば、また知らせる");
eq(T(1, 1000, 0).note(5), true, "1回で知らせる設定もできる");
console.log("avsync-unit OK " + n);
