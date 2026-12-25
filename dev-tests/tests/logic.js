const assert = require("assert");
const L = require("../src/public/js/wkt-player.js");
let n = 0; const t = (name, fn) => { fn(); n++; };

t("fmtTime", () => { assert.equal(L.fmtTime(0), "0:00"); assert.equal(L.fmtTime(65), "1:05"); assert.equal(L.fmtTime(3725), "1:02:05"); assert.equal(L.fmtTime(-3), "0:00"); assert.equal(L.fmtTime(NaN), "0:00"); });

t("updateProgress: 保存・削除・上限", () => {
  let a = L.updateProgress({}, "aaaaaaaaaaa", 100, 600, 1, 300);
  assert.deepEqual(a.aaaaaaaaaaa, { t: 100, d: 600, u: 1 });
  assert.ok(!("aaaaaaaaaaa" in L.updateProgress(a, "aaaaaaaaaaa", 3, 600, 2, 300)), "先頭5秒未満は消す");
  assert.ok(!("aaaaaaaaaaa" in L.updateProgress(a, "aaaaaaaaaaa", 595, 600, 2, 300)), "終わり10秒以内は消す");
  assert.ok(!("aaaaaaaaaaa" in L.updateProgress(a, "aaaaaaaaaaa", 20, 20, 2, 300)), "30秒未満の動画は保存しない");
  assert.ok(!("aaaaaaaaaaa" in L.updateProgress(a, "aaaaaaaaaaa", 100, Infinity, 2, 300)), "ライブは保存しない");
  const src = {}; for (let i = 0; i < 5; i++) src["v" + i] = { t: 50, d: 500, u: i };
  const out = L.updateProgress(src, "new", 50, 500, 99, 3);
  assert.deepEqual(Object.keys(out).sort(), ["new", "v3", "v4"], "古いものから消える");
  assert.equal(Object.keys(src).length, 5, "元は変更しない");
});

t("resumePoint", () => {
  assert.equal(L.resumePoint({ t: 120 }, 600, null), 120);
  assert.equal(L.resumePoint({ t: 2 }, 600, null), 0);
  assert.equal(L.resumePoint({ t: 595 }, 600, null), 0);
  assert.equal(L.resumePoint(null, 600, null), 0);
  assert.equal(L.resumePoint({ t: 120 }, 600, "30"), 30, "?t= が優先");
  assert.equal(L.resumePoint({ t: 120 }, 600, "9999"), 599, "長さを超えない");
  assert.equal(L.resumePoint({ t: 120 }, 600, "abc"), 120, "数字でない ?t= は無視");
  assert.equal(L.resumePoint({ t: 120 }, NaN, null), 0);
});

t("pickNextStream", () => {
  const o = [{ i: 0, auto: false, hls: false }, { i: 1, auto: true, hls: false }, { i: 2, auto: false, hls: true }, { i: 3, auto: false, hls: false }];
  assert.equal(L.pickNextStream(o, new Set()), 1, "統合を優先");
  assert.equal(L.pickNextStream(o, new Set([1])), 0);
  assert.equal(L.pickNextStream(o, new Set([0, 1])), 3, "HLSは後回し");
  assert.equal(L.pickNextStream(o, new Set([0, 1, 3])), 2, "HLSしか残らなければ使う");
  assert.equal(L.pickNextStream(o, new Set([0, 1, 2, 3])), -1);
  assert.equal(L.pickNextStream([], new Set()), -1);
});

t("nextServer", () => {
  assert.equal(L.nextServer([], "invidious"), "acethinker");
  assert.equal(L.nextServer(["invidious", "acethinker"], "acethinker"), "freemake");
  assert.equal(L.nextServer(L.SERVERS, "x"), null);
  const seen = ["invidious"]; let cur = "invidious", steps = 0;
  while (true) { const s = L.nextServer(seen, cur); if (!s) break; seen.push(s); cur = s; steps++; }
  assert.equal(steps, L.SERVERS.length - 1, "全サーバーを1回ずつで止まる (無限ループしない)");
});

t("parseWatchHref / pickRelated", () => {
  assert.equal(L.parseWatchHref("/wkt/watch/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(L.parseWatchHref("/wkt/watch/dQw4w9WgXcQ?list=PL1"), "dQw4w9WgXcQ");
  assert.equal(L.parseWatchHref("/wkt/watch/short"), null);
  assert.equal(L.parseWatchHref("https://evil.example/wkt/watch/dQw4w9WgXcQ"), null);
  assert.equal(L.parseWatchHref("//evil.example/wkt/watch/dQw4w9WgXcQ"), null);
  assert.equal(L.parseWatchHref("/wkt/watch/dQw4w9WgXcQx"), null, "12文字は不可");
  assert.equal(L.parseWatchHref(null), null);
  const links = [{ id: "A".repeat(11) }, { id: "B".repeat(11) }, { id: "C".repeat(11) }];
  assert.equal(L.pickRelated(links, "A".repeat(11), []).id, "B".repeat(11));
  assert.equal(L.pickRelated(links, "A".repeat(11), ["B".repeat(11)]).id, "C".repeat(11));
  assert.equal(L.pickRelated(links, "A".repeat(11), ["B".repeat(11), "C".repeat(11)]), null);
});

t("queueNeighbor", () => {
  const ids = ["a", "b", "c"];
  assert.deepEqual(L.queueNeighbor(ids, "a", 1), { id: "b", pos: 2, total: 3 });
  assert.equal(L.queueNeighbor(ids, "c", 1), null);
  assert.equal(L.queueNeighbor(ids, "a", -1), null);
  assert.deepEqual(L.queueNeighbor(ids, "c", -1), { id: "b", pos: 2, total: 3 });
  assert.equal(L.queueNeighbor(ids, "zzz", 1), null);
  assert.equal(L.queueNeighbor(null, "a", 1), null);
});
console.log("logic OK", n);
