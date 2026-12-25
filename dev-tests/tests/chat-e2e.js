// チャット: 実ブラウザ(Chromium)で、利用者2人 + 管理人が同時に使う通しテスト。
// 使い方: NODE_PATH=<playwright の場所> node chat-e2e.js <npm install 済みの実行用ディレクトリ>
const path = require("path"), fs = require("fs"), assert = require("assert");
const { fork } = require("child_process");
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] || "../run");
const outDir = path.join(__dirname, "out"); fs.mkdirSync(outDir, { recursive: true });
let n = 0; const ok = (c, m) => { n++; console.log("  ✓", m); assert.ok(c, m); };
const eq = (a, b, m) => { n++; console.log("  ✓", m); assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const child = fork(path.join(__dirname, "chat-e2e-server.js"), [root], { stdio: ["ignore", "inherit", "inherit", "ipc"] });
  const port = await new Promise((res, rej) => { child.once("message", (m) => res(m.port)); child.once("exit", () => rej(new Error("server exited"))); setTimeout(() => rej(new Error("server start timeout")), 30000); });
  const base = "http://127.0.0.1:" + port;
  const advance = (sec) => child.send({ advance: sec });
  const login = await fetch(base + "/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=wakame" });
  const cookies = login.headers.getSetCookie().map((c) => { const [nv] = c.split(";"); const i = nv.indexOf("="); return { name: nv.slice(0, i), value: nv.slice(i + 1), url: base }; });
  const b = await chromium.launch();
  const ctxs = [];
  const newPage = async (viewport = { width: 1000, height: 780 }) => {
    const ctx = await b.newContext({ viewport }); ctxs.push(ctx); await ctx.addCookies(cookies);
    const page = await ctx.newPage(); page.errors = []; page.on("pageerror", (e) => page.errors.push(e.message));
    return page;
  };
  const texts = (p) => p.$$eval("#list > li:not([hidden]) .text", (els) => els.map((e) => e.textContent));
  const nudgePoll = (p) => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); // 次の更新を今すぐにする
  const until = async (p, fn, ms = 9000, label = "") => { const t0 = Date.now(); for (;;) { await nudgePoll(p); const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error("timeout: " + label); await sleep(350); } };
  const joinAs = async (p, name) => {
    await p.goto(base + "/chat");
    await p.locator("#nameInput").fill(name);
    await p.locator("#agree").check();
    await p.locator("#joinBtn").click();
    await p.locator("#chat").waitFor({ state: "visible" });
  };
  const say = async (p, text) => { await p.locator("#text").fill(text); await p.locator("#sendBtn").click(); };

  try {
    const A = await newPage(), B = await newPage(), ADM = await newPage();

    // ===== 入室 =====
    await A.goto(base + "/chat");
    ok(await A.locator("#joinScreen").isVisible() && await A.locator("#chat").isHidden(), "最初は入室の画面(ルールが読める)");
    ok((await A.locator("#joinScreen li").count()) >= 5, "ルールが表示されている");
    ok(await A.locator("#joinBtn").isDisabled(), "同意するまで入室ボタンは押せない");
    await A.locator("#nameInput").fill("管理人");
    await A.locator("#agree").check();
    ok(await A.locator("#joinBtn").isEnabled(), "同意すると押せる");
    await A.locator("#joinBtn").click();
    await A.locator("#joinErr:not(:empty)").waitFor();
    ok(/使えません/.test(await A.locator("#joinErr").innerText()) && await A.locator("#chat").isHidden(), "なりすまし名は断られ、理由が出る: " + await A.locator("#joinErr").innerText());
    await A.locator("#nameInput").fill("<b>たろう</b>");
    await A.locator("#joinBtn").click();
    await A.locator("#chat").waitFor({ state: "visible" });
    const meA = await A.locator("#me").innerText();
    ok(/^<b>たろう<\/b>#[0-9a-f]{4}$/.test(meA), "名前#目印 が出る(HTMLっぽい名前も、そのまま文字として): " + meA);
    await joinAs(B, "はなこ");

    // ===== 送受信(通常の更新で、数秒以内に相手に届く) =====
    await say(A, "こんにちは！");
    await A.locator("#sendBtn", { hasText: "あと" }).waitFor({ timeout: 3000 });
    ok(await A.locator("#sendBtn").isDisabled(), "送信後は数秒、ボタンが「あとN秒」になり、連打できない");
    await until(A, async () => (await texts(A)).length === 1, 6000, "自分の発言");
    eq(await texts(A), ["こんにちは!"], "自分の発言がすぐ出る(全角！は半角に整う)");
    const t0 = Date.now();
    await B.waitForFunction(() => [...document.querySelectorAll("#list .text")].some((e) => e.textContent === "こんにちは!"), null, { timeout: 16000 });
    ok(true, `相手に届く(自然な更新で ${((Date.now() - t0) / 1000).toFixed(1)} 秒)`);
    ok(await A.locator("#list > li.mine").count() === 1 && await B.locator("#list > li.mine").count() === 0, "自分の発言だけ強調される");

    // ===== XSS =====
    advance(200); // 「入ったばかり」の制限を過ぎ、送信間隔も空ける(サーバーの時計を進める)
    await say(A, '<img src=x onerror="window.__xss=1"> <script>window.__xss=2</script>');
    await until(B, async () => (await texts(B)).length >= 2, 9000, "XSS文が届く");
    ok(await B.evaluate(() => window.__xss === undefined && document.querySelector("#list img, #list script") === null), "HTMLは実行されず、文字として表示される");
    ok((await texts(B))[1].includes("<img src=x"), "文字としてそのまま見える");

    // ===== 内容の検査(画面) =====
    advance(3);
    await say(A, "https://example.com をみて");
    await A.locator("#sendErr:not(:empty)").waitFor();
    ok(/リンク/.test(await A.locator("#sendErr").innerText()), "URLは止まり、理由が出る: " + await A.locator("#sendErr").innerText());
    eq((await texts(A)).length, 2, "止めたものは一覧に出ない");
    ok(await A.locator("#text").inputValue() !== "", "書いた文は残る(直して送り直せる)");

    // ===== 「言い方、だいじょうぶ？」 =====
    await A.locator("#text").fill("バカだなあ");
    await A.locator("#sendBtn").click();
    await A.locator("#nudge").waitFor({ state: "visible" });
    eq((await texts(A)).length, 2, "確認が出ている間は送られていない");
    await A.locator("#nudgeEdit").click();
    ok(await A.locator("#nudge").isHidden() && await A.locator("#text").inputValue() === "バカだなあ", "「書き直す」で確認が閉じ、文は残る");
    await A.locator("#sendBtn").click(); await A.locator("#nudge").waitFor({ state: "visible" });
    await A.locator("#text").fill("バカだなあ！"); // 書き直すと確認は閉じる
    ok(await A.locator("#nudge").isHidden(), "文を変えると確認は閉じる");
    await A.locator("#text").fill("バカだなあ"); await A.locator("#sendBtn").click(); await A.locator("#nudge").waitFor({ state: "visible" });
    await A.locator("#nudgeSend").click();
    await until(B, async () => (await texts(B)).includes("バカだなあ"), 9000, "確認後の発言が届く");
    ok(true, "「このまま送る」で送れて、相手に届く");

    // ===== 非表示(ミュート)=====
    await B.locator("#list > li").first().hover();
    await B.locator("#list > li .more").first().click();
    await B.locator(".menu button", { hasText: "非表示にする" }).click();
    ok(await B.locator("#list > li:not([hidden])").count() === 0, "非表示にすると、その人の発言がすべて消える");
    ok(/#[0-9a-f]{4} ✕/.test(await B.locator("#chips").innerText()), "非表示中の人が、解除できる形で並ぶ: " + await B.locator("#chips").innerText());
    await B.reload(); await B.locator("#chat").waitFor({ state: "visible" });
    await sleep(500);
    ok(await B.locator("#list > li:not([hidden])").count() === 0, "再読み込みしても非表示のまま(端末に保存)");
    await B.locator("#chips .chip").first().click();
    await until(B, async () => (await B.locator("#list > li:not([hidden])").count()) === 3, 6000, "解除で戻る");
    ok(true, "✕で非表示を解除すると、発言が戻る");

    // ===== 管理人: ログイン・設定 =====
    await ADM.goto(base + "/chat/admin");
    ok(await ADM.locator("#loginBox").isVisible() && await ADM.locator("#dash").isHidden(), "管理ページはログインから");
    await ADM.locator("#pw").fill("ちがうパスワード"); await ADM.locator("#loginBtn").click();
    await ADM.locator("#loginErr:not(:empty)").waitFor();
    ok(/ちがいます/.test(await ADM.locator("#loginErr").innerText()), "パスワードがちがうと断られる");
    await ADM.locator("#pw").fill("admin-pass-1"); await ADM.locator("#loginBtn").click();
    await ADM.locator("#dash").waitFor({ state: "visible" });
    await ADM.locator("#msgTable tbody tr").nth(2).waitFor();
    eq(await ADM.locator("#msgTable tbody tr").count(), 3, "管理画面に発言が一覧される");
    ok(/ふつうに使えます/.test(await ADM.locator("#status").innerText()), "状態が見える");
    // 通報で自動的に隠れる人数を1にする
    await ADM.locator("#reportHide").fill("1");
    await ADM.locator("#notice").fill("みんなで仲良く！");
    await ADM.locator("#words").fill("ぷりん\nだんご");
    await ADM.locator("#save").click();
    await ADM.locator("#saveMsg:not(:empty)").waitFor();
    ok(/保存しました/.test(await ADM.locator("#saveMsg").innerText()), "設定を保存できる");
    await until(A, async () => (await A.locator("#notice").isVisible()), 9000, "お知らせ");
    ok(/みんなで仲良く/.test(await A.locator("#notice").innerText()), "お知らせが利用者の画面に出る");
    advance(3);
    await say(B, "ぷりん たべたい"); await B.locator("#sendErr:not(:empty)").waitFor();
    ok(/使えません/.test(await B.locator("#sendErr").innerText()), "管理人が足したことばが、すぐ効く");

    // ===== 通報 =====
    advance(61); // 入ってから60秒たたないと通報できない
    const target = A.locator("#list > li.mine").nth(1); // Aの2番目の発言(XSS文)
    await B.locator("#list > li", { hasText: "<img src=x" }).hover();
    await B.locator("#list > li", { hasText: "<img src=x" }).locator(".more").click();
    await B.locator(".menu button", { hasText: "通報する" }).click();
    ok(/もう一度押すと通報/.test(await B.locator(".menu button").first().innerText()), "通報は、押し間違いを防ぐため2回押す");
    await B.locator(".menu button").first().click();
    await B.locator("#toast:not([hidden])").waitFor();
    ok(/通報しました/.test(await B.locator("#toast").innerText()), "通報できる");
    await until(A, async () => !(await texts(A)).some((t) => t.includes("<img src=x")), 9000, "隠れる");
    ok(true, "通報が一定数に達すると、その発言が全員から自動で消える");
    await ADM.locator("#refresh").click();
    await ADM.locator("#msgTable .badge.bad").first().waitFor();
    ok(/通報 1/.test(await ADM.locator("#msgTable .badge.bad").first().innerText()) && (await ADM.locator("#msgTable tr.hidden-row").count()) === 1, "管理画面に「通報 1」と「非表示中」が出る");
    await ADM.locator("#msgTable tr.hidden-row button", { hasText: "戻す" }).click();
    await until(A, async () => (await texts(A)).some((t) => t.includes("<img src=x")), 9000, "戻る");
    ok(true, "管理人が「戻す」と、また見える");

    // ===== 管理人がお休みにする / 解除 =====
    await ADM.locator("#refresh").click();
    const rowA = ADM.locator("#msgTable tbody tr", { hasText: "こんにちは" });
    await rowA.locator("button", { hasText: "お休み" }).click();
    await ADM.locator("#bansTable").waitFor({ state: "visible" });
    ok((await ADM.locator("#bansTable tbody tr").count()) === 1, "お休み中の一覧に出る");
    await until(A, async () => (await A.locator("#banner").innerText()).includes("お休み中"), 9000, "お休みの表示");
    ok(await A.locator("#text").isDisabled() && await A.locator("#sendBtn").isDisabled(), "お休み中は書き込めない(読むことはできる)");
    ok((await texts(A)).length >= 3, "お休み中も読める");
    await ADM.locator("#bansTable button", { hasText: "解除" }).click();
    await until(A, async () => !(await A.locator("#text").isDisabled()), 9000, "解除");
    ok(true, "解除すると、また書き込める");

    // ===== ルーム停止 =====
    await ADM.locator("#lock").check(); await ADM.locator("#save").click(); await ADM.locator("#saveMsg:not(:empty)").waitFor();
    await until(B, async () => (await B.locator("#banner").innerText()).includes("お休みにしています"), 9000, "停止の表示");
    ok(await B.locator("#text").isDisabled(), "管理人がお休みにすると、書き込みできない");
    await ADM.locator("#lock").uncheck(); await ADM.locator("#save").click();
    await until(B, async () => !(await B.locator("#text").isDisabled()), 9000, "再開");
    ok(true, "再開すると、また書き込める");

    // ===== 名前変更の待ち時間 =====
    await A.locator("#renameBtn").click();
    ok(await A.locator("#joinScreen").isVisible() && (await A.locator("#nameInput").inputValue()) === "<b>たろう</b>", "名前変更の画面(いまの名前が入っている)");
    await A.locator("#nameInput").fill("じろう"); await A.locator("#agree").check(); await A.locator("#joinBtn").click();
    await A.locator("#joinErr:not(:empty)").waitFor();
    ok(/あと\d+分後/.test(await A.locator("#joinErr").innerText()), "名前はすぐには変えられない: " + await A.locator("#joinErr").innerText());
    advance(301);
    await A.locator("#joinBtn").click();
    await A.locator("#chat").waitFor({ state: "visible" });
    ok((await A.locator("#me").innerText()).startsWith("じろう#"), "待てば変えられる");

    // ===== 再読み込み・トークンの不整合 =====
    await A.reload(); await A.locator("#chat").waitFor({ state: "visible" });
    await until(A, async () => (await texts(A)).length >= 3, 6000, "履歴");
    ok(true, "再読み込みしても入室ずみのまま(履歴も見える)");
    await A.evaluate(() => localStorage.setItem("wktChat.token", "garbage"));
    await A.reload(); await A.locator("#joinScreen").waitFor({ state: "visible" });
    ok(true, "壊れたトークンなら、入室の画面に戻る");

    // ===== 更新の頻度(保存先への負担) =====
    let polls = 0; B.on("request", (r) => { if (r.url().includes("/chat/api/poll")) polls++; });
    await sleep(15000);
    ok(polls >= 1 && polls <= 7, `動きが無いとき、更新は止まらず、間引かれる(15秒で ${polls} 回。間隔は最大15秒まで延びる)`);
    polls = 0;
    await B.evaluate(() => { Object.defineProperty(document, "hidden", { get: () => true, configurable: true }); });
    await sleep(15000);
    ok(polls <= 2, `タブが隠れている間は、ほぼ更新しない(15秒で ${polls} 回)`);
    await B.evaluate(() => { delete document.hidden; });

    // ===== 保存先が落ちたとき =====
    child.send({ failNext: 6 });
    await sleep(1500);
    await nudgePoll(B);
    await B.locator("#banner:not([hidden])").waitFor({ timeout: 9000 });
    ok(/つながりにくく/.test(await B.locator("#banner").innerText()), "保存先の障害のとき、利用者に分かる表示が出る");
    await until(B, async () => (await B.locator("#banner").isHidden()) || !(await B.locator("#banner").innerText()).includes("つながりにくく"), 40000, "復旧");
    ok(true, "復旧すれば、自動で元に戻る");

    // ===== 見た目(スクリーンショット) =====
    await A.goto(base + "/chat"); await A.locator("#nameInput").fill("さぶろう"); await A.locator("#agree").check(); await A.locator("#joinBtn").click(); await A.locator("#chat").waitFor({ state: "visible" });
    await sleep(1000);
    await A.screenshot({ path: path.join(outDir, "chat-desktop.png") });
    const M = await newPage({ width: 390, height: 780 });
    await M.goto(base + "/chat"); await M.screenshot({ path: path.join(outDir, "chat-join-mobile.png") });
    await M.locator("#nameInput").fill("まゆ"); await M.locator("#agree").check(); await M.locator("#joinBtn").click(); await M.locator("#chat").waitFor({ state: "visible" });
    await sleep(800); await M.screenshot({ path: path.join(outDir, "chat-mobile.png") });
    await ADM.screenshot({ path: path.join(outDir, "chat-admin.png"), fullPage: true });

    for (const [name, p] of [["A", A], ["B", B], ["管理人", ADM], ["M", M]]) ok(p.errors.length === 0, `画面の JavaScript エラーなし(${name}): ` + JSON.stringify(p.errors));
    console.log(`chat-e2e OK: ${n} checks`);
  } catch (e) { console.log("FAIL:", e.message); process.exitCode = 1; }
  await b.close(); child.kill(); process.exit(process.exitCode || 0);
})();
