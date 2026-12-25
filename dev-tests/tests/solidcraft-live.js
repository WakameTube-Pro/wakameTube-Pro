// SolidCraft ツール: 本物の Express + EJS で、ルート・ページ・ログイン保護・入力の扱いを確認する。
// 使い方: node solidcraft-live.js <実行用ディレクトリ>   ※ npm install --ignore-scripts 済みの作業コピーを渡す
const path = require("path"), assert = require("assert");
const root = path.resolve(process.argv[2] || "../run");
delete process.env.LOGIN_PASSWORD; // 指定しない(既定の "wakame" でログインする)
process.env.SESSION_SECRET = "x".repeat(40);
console.error = () => {};   // YouTube 初期化の失敗ログ(この環境にはネットが無い)を抑える
const app = require(path.join(root, "server.js"));
let n = 0; const ok = (c, m) => { n++; assert.ok(c, m); };
const srv = app.listen(0, "127.0.0.1", async () => {
  try {
    const base = "http://127.0.0.1:" + srv.address().port;
    // --- 未ログインならログイン画面へ(ツールはログインの内側) ---
    const anon = await fetch(base + "/tools/solidcraft", { redirect: "manual", headers: { accept: "text/html" } });
    ok(anon.status === 302 && anon.headers.get("location") === "/login", "未ログインは /login へ: " + anon.status);

    const login = await fetch(base + "/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=wakame" });
    const cookie = login.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
    ok(login.status === 200 && cookie, "ログインできる");
    const get = async (p) => { const r = await fetch(base + p, { headers: { cookie }, redirect: "manual" }); return { r, t: await r.text() }; };
    const srcOf = (html) => { const m = /<iframe id="scFrame" src="([^"]*)"/.exec(html); return m && m[1]; };

    // --- ツール一覧: 新しいカードがあり、既存の 3D エディタも残っている ---
    const list = await get("/tools");
    ok(list.r.status === 200, "/tools 200");
    ok(list.t.includes('href="/tools/solidcraft"') && list.t.includes("SolidCraft（3D CAD）"), "一覧に SolidCraft のカード");
    ok((list.t.match(/href="\/tools\/solidcraft"/g) || []).length === 1, "カードは 1 枚だけ");
    ok(list.t.includes('href="/tools/tool/editor-3d"'), "既存の 3D エディタのカードは残っている");

    // --- 既定は安定版 ---
    const d = await get("/tools/solidcraft");
    ok(d.r.status === 200 && /text\/html/.test(d.r.headers.get("content-type")), "ページ 200");
    ok(srcOf(d.t) === "https://docs.solidcraft.io/app/", "既定は安定版: " + srcOf(d.t));
    ok((d.t.match(/<a [^>]*aria-current="page"/g) || []).length === 1, "選択中の版がちょうど 1 つ(<a> 要素)");
    ok(d.t.includes('id="scOpenTab" class="sc-btn" href="https://docs.solidcraft.io/app/" target="_blank" rel="noopener noreferrer"'), "別タブで開くのリンク");
    ok(/allow="[^"]*fullscreen[^"]*"/.test(d.t) && d.t.includes('referrerpolicy="no-referrer"'), "iframe の allow / referrerpolicy");
    ok(d.t.includes('href="/tools"'), "戻るリンク");

    // --- 版の切り替え ---
    for (const [ch, url] of [["stable", "https://docs.solidcraft.io/app/"], ["rc", "https://docs.solidcraft.io/app-rc/"], ["edge", "https://docs.solidcraft.io/app-edge/"]]) {
      const x = await get("/tools/solidcraft?ch=" + ch);
      ok(srcOf(x.t) === url, ch + " -> " + srcOf(x.t));
      ok(x.t.includes(`href="/tools/solidcraft?ch=${ch}" title=`) && new RegExp(`ch=${ch}"[^>]*aria-current="page"`).test(x.t), ch + " が選択状態");
    }

    // --- 入力の扱い: 許可リスト以外は安定版。入力した文字列は、ページのどこにも出てこない ---
    const evil = ['x', '', 'RC', 'rc%20', '%20rc', 'rc%00', '__proto__', 'constructor', 'toString', '%22%3E%3Cscript%3Ealert(1)%3C%2Fscript%3E', 'https://evil.example/', '//evil.example/', 'javascript:alert(1)'];
    for (const v of evil) {
      const x = await get("/tools/solidcraft?ch=" + v);
      ok(x.r.status === 200 && srcOf(x.t) === "https://docs.solidcraft.io/app/", "不正な ch=" + v + " は安定版: " + srcOf(x.t));
      ok(!x.t.includes("evil.example") && !/<script>alert/.test(x.t), "入力が出力に混ざらない: " + v);
    }
    for (const q of ["ch=rc&ch=edge", "ch[]=rc", "ch[a]=rc", "ch[0]=edge"]) {
      const x = await get("/tools/solidcraft?" + q);
      ok(x.r.status === 200 && srcOf(x.t) === "https://docs.solidcraft.io/app/", "配列・入れ子の ch (" + q + ") は安定版: " + srcOf(x.t));
    }

    // --- iframe で埋め込まれても見られる(制約): フレームを禁止するヘッダを付けていない ---
    const h = d.r.headers;
    ok(!h.get("x-frame-options"), "X-Frame-Options を付けない");
    ok(!/frame-ancestors/i.test(h.get("content-security-policy") || ""), "CSP frame-ancestors を付けない");
    // iframe の移動を想定した確認(fetch は sec-fetch-* を上書きするので、生の http.request で送る)
    const rawGet = (p, headers) => new Promise((resolve, reject) => {
      const u = new URL(base + p);
      require("http").get({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers: { cookie, ...headers } }, (res) => {
        let b = ""; res.on("data", (c) => b += c); res.on("end", () => resolve({ status: res.statusCode, body: b }));
      }).on("error", reject);
    });
    const emb = await rawGet("/tools/solidcraft", { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" });
    ok(emb.status === 200 && emb.body.includes('id="scFrame"'), "別サイトの iframe からでも開ける: " + emb.status);
    // 対照: 別サイトからの「ページ移動でない」呼び出し(fetch など)は従来どおり止まる
    const ctl = await rawGet("/tools/solidcraft", { "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" });
    ok(ctl.status === 403, "対照: 別サイトの fetch は 403 のまま: " + ctl.status);

    // --- 既存のツール(取り込み型)が壊れていない ---
    const old = await get("/tools/tool/editor-3d");
    ok(old.r.status === 200 && old.t.includes("tools/tool/editor-3d?frame=1"), "既存ツールの枠表示は従来どおり");
    const old2 = await get("/tools/emb?id=wm");
    ok(old2.r.status === 200, "/tools/emb は従来どおり");
    console.log(`solidcraft-live OK: ${n} checks`);
  } catch (e) { console.log("FAIL:", e.message); process.exitCode = 1; }
  srv.close(); process.exit(process.exitCode || 0);
});
