// SolidCraft ツール: 実ブラウザ(Chromium)で、サイトのページ → 公式 Web 版(iframe)の起動までを通しで確認する。
// 使い方: NODE_PATH=<playwright の場所> node solidcraft-e2e.js <実行用ディレクトリ> [公式Web版を展開したディレクトリ]
//   第2引数あり: docs.solidcraft.io へのリクエストを、その展開済みビルド(GitHub Release の solidcraft-web-*.zip)に差し替えて、実際に起動するところまで見る
//   第2引数なし: 公式側は簡単な代役のページにして、このサイト側の画面(レイアウト・リンク・版の切り替え)だけを見る
const path = require("path"), fs = require("fs"), assert = require("assert");
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] || "../run");
const webDir = process.argv[3] ? path.resolve(process.argv[3]) : null;
delete process.env.LOGIN_PASSWORD; process.env.SESSION_SECRET = "x".repeat(40); // LOGIN_PASSWORD は指定しない(既定の "wakame" でログインする)
console.error = () => {};
const app = require(path.join(root, "server.js"));
const https = require("https"), os = require("os"), { execFileSync } = require("child_process");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".otf": "font/otf", ".ttf": "font/ttf", ".json": "application/json", ".webmanifest": "application/manifest+json", ".txt": "text/plain" };
let n = 0; const ok = (c, m) => { n++; console.log("  ✓", m); assert.ok(c, m); };
const outDir = path.join(__dirname, "out"); fs.mkdirSync(outDir, { recursive: true });

// 公式ビルドを docs.solidcraft.io として配信する手元の HTTPS サーバー(自己署名。ブラウザには host-resolver-rules で向ける)
function startOfficialMirror(dir) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sc-mirror-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", tmp + "/k.pem", "-out", tmp + "/c.pem", "-days", "2", "-subj", "/CN=docs.solidcraft.io", "-addext", "subjectAltName=DNS:docs.solidcraft.io"], { stdio: "ignore" });
  const s = https.createServer({ key: fs.readFileSync(tmp + "/k.pem"), cert: fs.readFileSync(tmp + "/c.pem") }, (req, res) => {
    const u = new URL(req.url, "https://docs.solidcraft.io");
    const rel = decodeURIComponent(u.pathname).replace(/^\/app\/?/, "") || "index.html";
    const file = path.join(dir, rel);
    if (!file.startsWith(dir + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream", "content-length": fs.statSync(file).size });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => s.listen(0, "127.0.0.1", () => r(s)));
}
const srv = app.listen(0, "127.0.0.1", async () => {
  const base = "http://127.0.0.1:" + srv.address().port;
  let b;
  try {
    const login = await fetch(base + "/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=wakame" });
    const cookies = login.headers.getSetCookie().map(c => { const [nv] = c.split(";"); const i = nv.indexOf("="); return { name: nv.slice(0, i), value: nv.slice(i + 1), url: base }; });
    const mirror = webDir ? await startOfficialMirror(webDir) : null;
    const args = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl", "--use-gl=angle"];
    if (mirror) args.push("--host-resolver-rules=MAP docs.solidcraft.io 127.0.0.1:" + mirror.address().port);
    b = await chromium.launch({ args });
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true });
    await ctx.addCookies(cookies);

    // docs.solidcraft.io へのリクエストを記録し、差し替える
    const seen = [];
    await ctx.route("https://docs.solidcraft.io/**", async (route) => {
      const req = route.request(); const u = new URL(req.url());
      seen.push({ url: req.url(), referer: req.headers()["referer"] || null, type: req.resourceType() + (req.frame().parentFrame() ? "/in-iframe" : "/top") });
      const isStable = u.pathname.startsWith("/app/") || u.pathname === "/app";
      if (webDir && isStable) return route.continue();
      if (!webDir || !isStable) {
        return route.fulfill({ contentType: "text/html", body: `<!doctype html><title>stub</title><body style="margin:0;background:#1f2328;color:#9ca3af;font:14px sans-serif;display:grid;place-items:center;height:100vh">stub of ${u.pathname}</body>` });
      }
    });

    const page = await ctx.newPage();
    const errs = [], msgs = [];
    page.on("pageerror", e => errs.push(e.message));
    page.on("console", m => msgs.push(m.text()));

    // ---------- 画面(デスクトップ) ----------
    await page.goto(base + "/tools/solidcraft");
    ok((await page.title()).includes("SolidCraft"), "タイトル: " + await page.title());
    ok(await page.locator('a:has-text("戻る")').getAttribute("href") === "/tools", "戻る → /tools");
    ok(await page.locator("#scOpenTab").getAttribute("href") === "https://docs.solidcraft.io/app/", "別タブで開く → 安定版の URL");
    ok(await page.locator("#scOpenTab").getAttribute("target") === "_blank", "別タブで開く は新しいタブ");
    const allow = await page.locator("#scFrame").getAttribute("allow");
    ok(/fullscreen/.test(allow) && /clipboard-write/.test(allow) && /hid/.test(allow), "iframe の allow: " + allow);
    ok(await page.locator("#scFrame").getAttribute("referrerpolicy") === "no-referrer", "referrerpolicy=no-referrer");
    // iframe の枠が、上のバーを除いた残りの高さをほぼ使い切っている
    const geo = await page.evaluate(() => { const f = document.getElementById("scFrame").getBoundingClientRect(); return { top: f.top, h: f.height, w: f.width, vh: innerHeight, vw: innerWidth, sy: scrollY, docH: document.documentElement.scrollHeight }; });
    ok(geo.w === geo.vw && Math.abs(geo.top + geo.h - geo.vh) <= 1 && geo.docH <= geo.vh, `枠は画面の下端まで・横幅いっぱい・ページはスクロールしない: ${JSON.stringify(geo)}`);
    ok(geo.h > geo.vh * 0.6, "枠が十分に大きい: " + Math.round(geo.h) + "/" + geo.vh);

    // ---------- 公式 Web 版の起動 ----------
    let frame = null;
    for (let i = 0; i < 40 && !frame; i++) { frame = page.frames().find(f => f.url().startsWith("https://docs.solidcraft.io/app/")); if (!frame) await new Promise(r => setTimeout(r, 250)); }
    ok(!!frame, "公式の Web 版が iframe で読み込まれる: " + (frame && frame.url()));
    if (webDir) {
      let st = null; const t0 = Date.now();
      while (Date.now() - t0 < 200000) {
        st = await frame.evaluate(() => ({ canvas: !!document.querySelector("canvas"), api: typeof window.solidcraft })).catch(() => null);
        if (st && st.canvas && st.api === "object") break; await new Promise(r => setTimeout(r, 2000));
      }
      ok(st && st.canvas && st.api === "object", `SolidCraft が iframe の中で起動した (${((Date.now() - t0) / 1000).toFixed(0)}秒, ${JSON.stringify(st)})`);
      const ver = await frame.evaluate(() => document.body.innerText).catch(() => "");
      const vr = await frame.evaluate(async () => { try { return JSON.stringify(await window.solidcraft.request("ui.inspect")).slice(0, 80); } catch (e) { return "ERR " + e.message; } });
      ok(!/^ERR/.test(vr), "コマンド API (window.solidcraft) が iframe の中で応答する: " + vr);
      // 3D マウス用の hid を allow に入れたので、「hid is not allowed」の警告は出ない
      ok(!msgs.some(m => /Permissions policy violation: hid/.test(m)), "allow=hid が効いて、権限ポリシー違反の警告が出ない");
      // ページに書いた注意が本当かの確認: 別オリジンの iframe では、ファイルダイアログがブラウザに止められる
      const pick = await frame.evaluate(async () => { try { await window.showSaveFilePicker({}); return "opened"; } catch (e) { return e.name + ": " + e.message; } });
      ok(/^SecurityError: .*Cross origin sub frames/.test(pick), "注意書きどおり、iframe 内のファイルダイアログは SecurityError: " + pick);
      const opfs = await frame.evaluate(async () => { try { await navigator.storage.getDirectory(); return "ok"; } catch (e) { return e.name; } });
      ok(opfs === "ok", "iframe 内でもブラウザ内の保存領域(OPFS)は使える");
    }
    // 公式側へのリクエストに、このサイトのアドレス(Referer)が付いていない
    const docReq = seen.find(s => s.type === "document/in-iframe");
    ok(docReq && docReq.referer === null, "iframe 自身の読み込みに Referer が付かない(このサイトのアドレスを公式に送らない)");
    ok(seen.length > 0 && seen.every(s => !String(s.referer || "").startsWith(base)), `公式側へのリクエスト ${seen.length} 件のどれにも、このサイトのアドレスが含まれない`);
    await page.screenshot({ path: path.join(outDir, "solidcraft-desktop.png") });

    // ---------- 版の切り替え(クリックで /tools/solidcraft?ch=... に移動 → iframe が別の版になる) ----------
    await page.locator('a.sc-chip:has-text("開発版")').click();
    await page.waitForURL("**/tools/solidcraft?ch=edge");
    ok(await page.locator("#scFrame").getAttribute("src") === "https://docs.solidcraft.io/app-edge/", "開発版 → /app-edge/");
    ok(await page.locator("#scOpenTab").getAttribute("href") === "https://docs.solidcraft.io/app-edge/", "別タブで開く も開発版に追従");
    ok(await page.locator('a.sc-chip[aria-current="page"]').innerText() === "開発版", "選択中の版の表示が切り替わる");
    await page.locator('a.sc-chip:has-text("先行版")').click();
    await page.waitForURL("**/tools/solidcraft?ch=rc");
    ok(await page.locator("#scFrame").getAttribute("src") === "https://docs.solidcraft.io/app-rc/", "先行版 → /app-rc/");

    // ---------- 全画面ボタン / 注意書き ----------
    const det = page.locator("details.sc-more");
    ok(await det.evaluate(d => !d.open), "くわしい注意は最初は閉じている");
    await det.locator("summary").click();
    ok(await det.evaluate(d => d.open), "クリックで開く");
    await page.locator('details.sc-more a[href="https://solidcraft.io/app"]').waitFor();
    await page.locator('details.sc-more a[href="https://github.com/tangency-labs/solidcraft"]').waitFor();
    ok(true, "公式サイト・GitHub へのリンクがある");
    await page.screenshot({ path: path.join(outDir, "solidcraft-notes.png") });

    // ---------- スマホ幅 ----------
    const mp = await ctx.newPage(); await mp.setViewportSize({ width: 390, height: 780 });
    await mp.goto(base + "/tools/solidcraft?ch=edge");
    const mg = await mp.evaluate(() => { const f = document.getElementById("scFrame").getBoundingClientRect(); return { w: f.width, vw: innerWidth, bottom: f.bottom, vh: innerHeight, top: f.top, docW: document.documentElement.scrollWidth }; });
    ok(mg.docW <= mg.vw && Math.abs(mg.bottom - mg.vh) <= 1 && mg.top < mg.vh * 0.5, `スマホ幅でも横にはみ出さず、枠は下端まで: ${JSON.stringify(mg)}`);
    await mp.screenshot({ path: path.join(outDir, "solidcraft-mobile.png") });

    // ---------- ツール一覧のカード ----------
    const lp = await ctx.newPage(); await lp.goto(base + "/tools");
    await lp.locator('a[href="/tools/solidcraft"]').click();
    await lp.waitForURL("**/tools/solidcraft");
    ok(true, "ツール一覧のカードから開ける");
    await lp.goto(base + "/tools");
    await lp.fill("#search", "cad");
    const visible = await lp.$$eval(".app-card", cs => cs.filter(c => c.style.display !== "none").map(c => c.querySelector(".app-title").textContent));
    ok(visible.some(t => t.includes("SolidCraft")), "ツール検索「cad」で見つかる: " + JSON.stringify(visible));

    ok(errs.length === 0, "サイト側の画面に JavaScript エラーが無い " + JSON.stringify(errs));
    console.log(`solidcraft-e2e OK: ${n} checks` + (webDir ? " (公式ビルドの起動まで確認)" : " (公式側は代役。起動は未確認)"));
  } catch (e) { console.log("FAIL:", e.message); process.exitCode = 1; }
  if (b) await b.close(); srv.close(); process.exit(process.exitCode || 0);
});
