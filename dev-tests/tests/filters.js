const assert = require("assert");
const Module = require("module");
const orig = Module._load;
Module._load = function (req, ...a) {
  try { return orig.call(this, req, ...a); }
  catch (e) { if (e.code === "MODULE_NOT_FOUND" && !req.startsWith(".")) return new Proxy(function () {}, { get: (t, k) => k === "__esModule" ? false : t[k] || (() => ({})), apply: () => ({}) }); throw e; }
};
const y = require("../src/server/youtube.js");
for (const k of ["sanitizeSearchFilters", "toYoutubeiSearchFilters", "getCaptionVtt", "getCaptionTracks", "search"]) assert.equal(typeof y[k], "function", k);
const s = y.sanitizeSearchFilters;
assert.deepEqual(s({}), {});
assert.deepEqual(s({ type: "video", date: "week", duration: "long", sort: "view_count" }), { type: "video", date: "week", duration: "long", sort: "view_count" });
assert.deepEqual(s({ type: "evil", date: ["week"], duration: "x", sort: {} }), {});
assert.deepEqual(s(null), {});
console.log(JSON.stringify(y.toYoutubeiSearchFilters({ type: "live", date: "today", duration: "short", sort: "rating" })));
console.log(JSON.stringify(y.toYoutubeiSearchFilters({ type: "channel" })), JSON.stringify(y.toYoutubeiSearchFilters({})));
console.log("filters OK");
