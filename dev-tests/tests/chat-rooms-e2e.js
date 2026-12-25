// チャットの「部屋」機能(全体チャットのほか、DM・グループを作れる)を、実ブラウザ(Chromium)で確かめる。
// chat-e2e.js と同じ土台(chat-e2e-server.js)を使い、時計を進めたり本物のCookie/セッションで動かす。
// 使い方: NODE_PATH=<playwright の場所> node chat-rooms-e2e.js <npm install 済みの実行用ディレクトリ>
"use strict";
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
  const port = await new Promise((res, rej) => { child.once("message", (m) => res(m.port)); child.once("exit", () => rej(new Error("server exited"))); setTimeout(() => rej(new Error("server start timeout")), 15000); });
  const base = "http://127.0.0.1:" + port;
  const login = await fetch(base + "/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=wakame" });
  const cookies = login.headers.getSetCookie().map((c) => { const [nv] = c.split(";"); const i = nv.indexOf("="); return { name: nv.slice(0, i), value: nv.slice(i + 1), url: base }; });
  const b = await chromium.launch();
  const ctxs = [];
  const newPage = async () => {
    const ctx = await b.newContext({ viewport: { width: 1000, height: 820 } }); ctxs.push(ctx); await ctx.addCookies(cookies);
    const page = await ctx.newPage(); page.errors = []; page.on("pageerror", (e) => page.errors.push(e.message));
    return page;
  };
  const joinAs = async (p, name) => {
    await p.goto(base + "/chat");
    await p.locator("#nameInput").fill(name);
    await p.locator("#agree").check();
    await p.locator("#joinBtn").click();
    await p.locator("#chat").waitFor({ state: "visible" });
  };
  const nudgePoll = (p) => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const until = async (p, fn, ms = 9000) => { const t0 = Date.now(); for (;;) { await nudgePoll(p); const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error("timeout waiting"); await sleep(150); } };
  const texts = (p) => p.$$eval("#list > li:not([hidden]) .text", (els) => els.map((e) => e.textContent));
  const openRooms = async (p) => {
    if (await p.locator("#roomsScreen").isVisible()) return; // すでに開いていれば、そのまま(閉じているボタンが隠れて押せないため)
    await p.locator("#roomsBtn").click();
    await p.locator("#roomsScreen").waitFor({ state: "visible" });
  };
  const roomRowNames = (p) => p.locator("#roomList li").allInnerTexts();

  try {
    const A = await newPage(), B = await newPage(), C = await newPage(), ADM = await newPage();
    await joinAs(A, "たろう");
    await joinAs(B, "はなこ");
    await joinAs(C, "さぶろう");

    // ===== 部屋パネルの初期表示 =====
    await openRooms(A);
    ok((await roomRowNames(A)).some((t) => t.includes("📣") && t.includes("ひろば")), "最初は全体チャットだけが出る");
    ok(await A.locator("#inviteBox").isHidden(), "招待コードは、まだ出ていない");

    // ===== グループを作る =====
    await A.locator("#makeGroupBtn").click();
    await A.locator("#groupNameInput").fill("しね"); // 使えないことば
    await A.locator("#groupCreateBtn").click();
    await A.locator("#roomsErr:not(:empty)").waitFor();
    ok(/ことば/.test(await A.locator("#roomsErr").innerText()), "グループ名に使えないことばがあると断られる");
    await A.locator("#groupNameInput").fill("ゲーム部");
    await A.locator("#groupCreateBtn").click();
    await A.locator("#inviteBox:not([hidden])").waitFor();
    const groupInvite = await A.locator("#inviteCode").innerText();
    ok(groupInvite.length >= 8, "グループの招待コードが表示される: " + groupInvite);
    ok((await roomRowNames(A)).some((t) => t.includes("👥") && t.includes("ゲーム部")), "作ったグループが一覧に出る");

    // ===== 招待コードで、はなこが参加する =====
    await openRooms(B);
    await B.locator("#joinCodeInput").fill("でたらめなコード");
    await B.locator("#joinCodeBtn").click();
    await B.locator("#roomsErr:not(:empty)").waitFor();
    ok(/使えません/.test(await B.locator("#roomsErr").innerText()), "でたらめな招待コードは断られる");
    await B.locator("#joinCodeInput").fill(groupInvite);
    await B.locator("#joinCodeBtn").click();
    await B.locator("#roomTitle", { hasText: "ゲーム部" }).waitFor();
    ok(true, "参加すると、自動でその部屋に切り替わる");

    // ===== グループでの会話 =====
    // たろう(A)は、まだ全体チャットのまま(グループ作成では自動で切り替わらない)なので、自分で切り替える
    await openRooms(A);
    await A.locator("#roomList button", { hasText: "ゲーム部" }).click();
    await A.locator("#roomTitle", { hasText: "ゲーム部" }).waitFor();
    await A.locator("#text").fill("ここはゲーム部だよ");
    await A.locator("#sendBtn").click();
    await until(B, async () => (await texts(B)).includes("ここはゲーム部だよ"));
    ok(true, "グループ内の発言が、もう一方の画面に届く");

    // 全体チャットに戻すと、グループの発言は見えない
    await B.locator("#roomsBtn").click();
    await B.locator("#roomList button", { hasText: "ひろば" }).click();
    await B.locator("#roomTitle", { hasText: "ひろば" }).waitFor();
    ok(!(await texts(B)).includes("ここはゲーム部だよ"), "全体チャットに戻すと、グループの発言は出てこない(別の一覧)");

    // ===== グループの名前を変える =====
    await openRooms(A);
    A.once("dialog", (d) => d.accept("ゲーム部(改)"));
    await A.locator("#roomList li", { hasText: "ゲーム部" }).locator("button", { hasText: "名前" }).click();
    await A.locator("#roomList", { hasText: "ゲーム部(改)" }).waitFor();
    ok(true, "グループの名前を変えられる");

    // ===== DM: 2人までしか入れない =====
    await A.locator("#roomsClose").click();
    await openRooms(A);
    await A.locator("#makeDmBtn").click();
    await A.locator("#inviteBox:not([hidden])").waitFor();
    const dmInvite = await A.locator("#inviteCode").innerText();
    await A.locator("#roomsClose").click();

    await openRooms(C);
    await C.locator("#joinCodeInput").fill(dmInvite);
    await C.locator("#joinCodeBtn").click();
    await C.locator("#roomTitle", { hasText: "たろう" }).waitFor();
    ok(true, "DMに参加すると、相手(たろう)の名前がタイトルになる");

    // 3人目(はなこ)は、もう入れない
    await openRooms(B);
    await B.locator("#joinCodeInput").fill(dmInvite);
    await B.locator("#joinCodeBtn").click();
    await B.locator("#roomsErr:not(:empty)").waitFor();
    ok(/使えません/.test(await B.locator("#roomsErr").innerText()), "DMが満員だと、3人目はもう参加できない");

    // ===== 抜ける =====
    await B.locator("#roomsClose").click();
    await openRooms(B);
    await B.locator("#roomList li", { hasText: "ゲーム部(改)" }).locator("button", { hasText: "抜ける" }).click();
    await sleep(300);
    ok(!(await roomRowNames(B)).some((t) => t.includes("ゲーム部")), "抜けると、一覧から消える");

    // ===== 管理人: グループは見える、DMは見られない =====
    await ADM.goto(base + "/chat/admin");
    await ADM.locator("#pw").fill("admin-pass-1"); await ADM.locator("#loginBtn").click();
    await ADM.locator("#dash").waitFor({ state: "visible" });
    await ADM.locator("#roomSel").waitFor();
    const opts = await ADM.locator("#roomSel option").allTextContents();
    ok(opts.some((t) => t.includes("ひろば")), "管理画面の部屋選びに、全体チャットがある");
    ok(opts.some((t) => t.includes("ゲーム部(改)")), "管理画面の部屋選びに、グループがある");
    // 名前での確認だけだと、名前の無いDM(名前は常に空)が紛れ込んでも気づけないので、件数そのものも確かめる
    eq(opts.length, 2, "管理画面の部屋選びは、全体チャットとグループ1つの、ちょうど2件だけ(作ったDMは含まない)");
    await ADM.locator("#roomSel").selectOption({ label: opts.find((t) => t.includes("ゲーム部(改)")) });
    await ADM.locator("#msgTable tbody tr", { hasText: "ここはゲーム部だよ" }).waitFor();
    ok(true, "グループを選ぶと、その部屋の発言が管理画面に出る");
    eq(ADM.errors.length + A.errors.length + B.errors.length + C.errors.length, 0, "画面のJavaScriptエラーなし");

    await A.screenshot({ path: path.join(outDir, "chat-rooms.png"), fullPage: true });
  } finally {
    for (const c of ctxs) await c.close().catch(() => {});
    await b.close();
    child.kill();
  }
  console.log("chat-rooms-e2e OK " + n);
  process.exit(0);
})().catch((e) => { console.log("NG:", e && e.stack || e); process.exit(1); });
