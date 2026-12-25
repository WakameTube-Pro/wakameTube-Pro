// express / axios を差し替えて、get.js のハンドラーを直接呼び出す (外部通信は発生しない)
const Module = require("module"); const path = require("path"); const assert = require("assert");
const SRC = process.argv[2];
const routes = {}; let axiosCalls = 0;
const orig = Module._load;
Module._load = function (req, parent) {
  if (req === "express") return { Router: () => ({ get: (p, h) => { routes[p] = h; } }) };
  if (req === "axios") return { get: async (url) => { axiosCalls++; return { data: '<a href="/x">x</a><script>1</script>' }; } };
  return orig.apply(this, arguments);
};
require(path.join(SRC, "controllers/tool/src/get.js"));
const mkRes = () => { const r = { code: 200, headers: {}, body: "" };
  r.status = (c) => { r.code = c; return r; }; r.set = (k, v) => { r.headers[k] = v; return r; }; r.send = (b) => { r.body = b; return r; };
  r.append = (k, v) => { r.headers[k] = [].concat(r.headers[k] || [], v).join(", "); return r; }; return r; };
const call = async (route, Url) => { const res = mkRes(); await routes[route]({ params: { Url } }, res); return res; };
(async () => {
  let r;
  for (const route of ["/get/:Url", "/gethtml/:Url"]) {
    for (const u of ["http://127.0.0.1/", "http://localhost/", "http://169.254.169.254/latest/meta-data/", "file:///etc/passwd", "http://[::1]/"]) {
      r = await call(route, encodeURIComponent(u)); assert.strictEqual(r.code, 400, route + " " + u); }
    r = await call(route, "%E0%A4%A"); assert.strictEqual(r.code, 400, "malformed % must not hang/throw");
    r = await call(route, "not-a-url"); assert.strictEqual(r.code, 400);
  }
  assert.strictEqual(axiosCalls, 0, "blocked URLs must never reach axios");
  // 正常系: 公開URLは取得され、リンクが書き換わり、sandbox CSP が付く
  r = await call("/get/:Url", encodeURIComponent("https://example.com/")); assert.strictEqual(r.code, 200);
  assert.ok(r.body.includes("/tools/html/get/https"), "links rewritten");
  assert.ok(/sandbox/.test(r.headers["Content-Security-Policy"]) && !/allow-same-origin/.test(r.headers["Content-Security-Policy"]));
  // XSS: <title> に入る URL がエスケープされる
  r = await call("/gethtml/:Url", encodeURIComponent('https://example.com/?</title><script>alert(1)</script>'));
  assert.ok(!r.body.includes("<title>View Source: https://example.com/?</title><script>"), "title must be escaped");
  assert.ok(r.body.includes("&lt;/title&gt;&lt;script&gt;"));
  console.log("OK: get.js handler checks passed, axios calls =", axiosCalls);
})().catch((e) => { console.error("FAIL:", e.message); process.exit(1); });
