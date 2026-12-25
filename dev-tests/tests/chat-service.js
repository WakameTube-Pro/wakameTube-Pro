// チャットの中核(server/chat/service.js)のテスト。時計を進めながら、荒れ防止のルールを1つずつ確かめる。
// 同じシナリオを、メモリ版の保存先と Upstash 版(偽サーバー)の両方で流す。
// 使い方: node chat-service.js <ソースの絶対パス>
const path = require("path"), assert = require("assert");
const { createFakeUpstash } = require("./fake-upstash.js");
const SRC = path.resolve(process.argv[2] || "../src");
const { createChat, ChatError } = require(path.join(SRC, "server/chat/service.js"));
const S = require(path.join(SRC, "server/chat/store.js"));

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };
const SECRET = "s".repeat(40), ADMIN_PW = "admin-pass-1", SITE_PW = "site-password-long";

async function code(p) { try { await p; return null; } catch (e) { if (e instanceof ChatError) return e.code; throw e; } }
async function err(p) { try { await p; return null; } catch (e) { if (e instanceof ChatError) return e; throw e; } }

async function main() {
  const clock = { t: 1_800_000_000_000 };
  const now = () => clock.t;
  const sec = (s) => { clock.t += s * 1000; };
  const fake = await createFakeUpstash({ now });
  const makers = {
    memory: () => S.createMemoryStore({ now }),
    upstash: () => { fake.db.clear(); return S.createUpstashStore({ url: fake.url, token: fake.token }); },
  };

  for (const [kind, makeStore] of Object.entries(makers)) {
    const tag = `[${kind}] `;
    const build = (over = {}) => {
      clock.t = 1_800_000_000_000;
      const store = makeStore();
      const chat = createChat({ store, secret: SECRET, adminPassword: ADMIN_PW, secrets: [ADMIN_PW, SITE_PW], now, ...over });
      const join = async (name, ip = "203.0.113.5", token) => chat.join({ token, name, agree: true, ip });
      // 入ってから「入ったばかり」の期間を過ぎるまで待つ(他の人の時計も進む)
      const adult = async (name, ip) => { const u = await join(name, ip); sec(chat.L.probationSec + 1); return u; };
      const say = (u, text, extra = {}) => chat.send({ token: u.token, room: "main", text, ...extra });
      const poll = (u, after = 0) => chat.poll({ token: u.token, room: "main", after });
      const admin = async () => (await chat.adminLogin({ password: ADMIN_PW, ip: "198.51.100.9" })).token;
      return { chat, store, join, adult, say, poll, admin };
    };

    // ===== 入室 =====
    {
      const { chat, join } = build();
      eq(await code(chat.join({ name: "たろう", agree: false, ip: "1.1.1.1" })), "agree", tag + "同意なしでは入れない");
      eq(await code(chat.join({ name: "管理人", agree: true, ip: "1.1.1.1" })), "name-reserved", tag + "なりすまし名は不可");
      eq(await code(chat.join({ name: "example.com", agree: true, ip: "1.1.1.1" })), "name-unsafe", tag + "URL入りの名前は不可");
      eq(await code(chat.join({ name: "しね", agree: true, ip: "1.1.1.1" })), "name-word", tag + "暴言の名前は不可");
      const a = await join("たろう");
      ok(/^c1\.[\w-]{16,40}\.[\w-]{32}$/.test(a.token) && /^[0-9a-f]{4}$/.test(a.tag) && a.name === "たろう", tag + "トークンと目印(4桁)");
      eq(a.ok, true, tag + "join の成功応答は ok: true(画面側が ok で成否を見る)");
      const a2 = await join("たろう", "203.0.113.5", a.token);
      eq([a2.token, a2.tag], [a.token, a.tag], tag + "同じトークンなら同じ目印");
      const b = await join("たろう");
      ok(b.tag !== a.tag && b.token !== a.token, tag + "同じ名前でも別の端末は別の目印(なりすまし防止)");
      eq(await code(join("はなこ", "203.0.113.5", a.token)), "rename-cooldown", tag + "名前変更は5分待つ");
      sec(301);
      eq((await join("はなこ", "203.0.113.5", a.token)).name, "はなこ", tag + "5分後は変えられる");
      // 偽造・改ざん
      const forged = a.token.slice(0, -2) + (a.token.endsWith("AA") ? "BB" : "AA");
      eq(await code(chat.poll({ token: forged, room: "main", after: 0 })), "need-join", tag + "改ざんしたトークンは拒否");
      eq(await code(chat.poll({ token: "x", room: "main", after: 0 })), "need-join", tag + "でたらめなトークンは拒否");
      const other = createChat({ store: makeStore(), secret: "t".repeat(40), adminPassword: ADMIN_PW, now });
      eq(await code(other.poll({ token: a.token, room: "main", after: 0 })), "need-join", tag + "別の鍵で作ったトークンは拒否");
      eq(await code(chat.poll({ token: a.token, room: "nope", after: 0 })), "no-room", tag + "ない部屋");
    }
    // 同じ回線から新しい端末を作りすぎない
    {
      const { chat, join } = build({ limits: { newDevicesPerHour: 3 } });
      for (let i = 0; i < 3; i++) await join("ゲスト" + i, "192.0.2.1");
      eq(await code(join("ゲスト3", "192.0.2.1")), "too-many-devices", tag + "同じ回線の4台目は断る");
      await join("ゲスト3", "192.0.2.2");
      sec(3601);
      await join("ゲスト4", "192.0.2.1");
      ok(true, tag + "別の回線・1時間後は入れる");
    }

    // ===== 発言の基本・読み取り =====
    {
      const { chat, adult, say, poll } = build();
      const a = await adult("たろう"), b = await adult("はなこ");
      const r1 = await say(a, "こんにちは");
      ok(r1.ok && r1.id === 1, tag + "送れる");
      sec(3);
      await say(b, "はじめまして！"); // 全角の「！」は、NFKC で半角の「!」になる
      const p = await poll(a, 0);
      eq(p.msgs.map((m) => [m.id, m.n, m.x]), [[1, "たろう", "こんにちは"], [2, "はなこ", "はじめまして!"]], tag + "古い順に読める");
      ok(/^[0-9a-f]{4}$/.test(p.msgs[0].g) && p.msgs[0].g !== p.msgs[1].g, tag + "目印がつく");
      ok(!JSON.stringify(p).includes('"uk"') && !("m" in p.msgs[0]), tag + "公開の応答に端末キー・内部フラグを含めない");
      eq((await poll(a, 1)).msgs.map((m) => m.id), [2], tag + "after 以降だけ返る");
      eq((await poll(a, 99)).msgs, [], tag + "新着なし");
      eq([p.cfg.lock, p.cfg.slow, p.cfg.auto, p.ban], [false, 0, false, null], tag + "部屋の状態");
      // 整形(全角・見えない文字・繰り返し)
      sec(3);
      await say(a, "ｈｅｌｌｏ\u200B　　world wwwwwwwwwwwwww");
      eq((await poll(a, 2)).msgs[0].x, "hello world wwwwwww", tag + "保存前に整える");
      // 形
      sec(3);
      eq(await code(say(a, "")), "empty", tag + "空");
      eq(await code(say(a, "!!!")), "empty", tag + "記号だけ");
      eq(await code(say(a, "あいうえお".repeat(41))), "long", tag + "201文字");
      eq(await code(say(a, "a\nb\nc\nd")), "lines", tag + "4行");
      eq(await code(say(a, "😀😁😂🤣😃😄😅😆😉😊😋😎😍")), "emoji", tag + "絵文字13個");
      eq(await code(say(a, 12345)), "long", tag + "文字列でない入力");
      eq(await code(say({ token: "bad" }, "x")), "need-join", tag + "トークン不正");
      eq(await code(chat.send({ token: a.token, room: "main", text: "x".repeat(5000) })), "long", tag + "極端に長い入力は中身を調べずに断る");
    }

    // ===== 速さの制限 =====
    {
      const { chat, join, adult, say } = build();
      const n = await join("あたらしい");
      await say(n, "はじめまして");
      sec(3);
      const e = await err(say(n, "よろしく"));
      eq([e.code, e.extra.retryAfter], ["slow", 8], tag + "入ったばかりは8秒に1回");
      ok(/入ったばかり/.test(e.message), tag + "理由の説明(入ったばかり)");
      sec(6);
      ok((await say(n, "よろしく")).ok, tag + "8秒たてば送れる");
      sec(chat.L.probationSec);
      // 「入ったばかり」を過ぎると2秒間隔・10秒に4通
      const a = await adult("ふつう");
      const sent = [];
      for (let i = 0; i < 5; i++) { sent.push(await code(say(a, "メッセージ" + i))); sec(2); }
      eq(sent, [null, null, null, null, "rate"], tag + "10秒に4通まで");
      sec(10);
      ok((await say(a, "もどった")).ok, tag + "窓が終われば送れる");
      // 同じ内容の連投
      sec(3);
      await say(a, "同じ内容");
      sec(3);
      eq(await code(say(a, "同じ内容！")), "dup", tag + "同じ内容(記号違い)は連投できない");
      sec(61);
      ok((await say(a, "同じ内容")).ok, tag + "60秒たてば同じ内容も送れる");
      // 速すぎて止められたあと、待って同じ文を送り直しても「同文」にならない
      sec(3);
      await say(a, "A");
      const fast = await code(say(a, "B"));
      sec(3);
      eq([fast, await code(say(a, "B"))], ["slow", null], tag + "速すぎで止まった文を、待って送り直せる");
    }

    // ===== 内容の検査 =====
    {
      const { chat, adult, say, poll } = build({ limits: { rejLimit: 100 } }); // 「止められ続けるとお休み」は別の項目で確かめるので、ここでは外す
      const a = await adult("たろう");
      const tryText = async (text, want, label) => { sec(3); eq(await code(say(a, text)), want, tag + label); };
      await tryText("https://example.com を見て", "url", "URL");
      await tryText("example . com で検索", "url", "URL(区切りで隠す)");
      await tryText("ライン交換しよ", "contact", "連絡先の誘い");
      await tryText("090-1234-5678 にかけて", "pii", "電話番号");
      await tryText("foo(at)gmail.com まで", "pii", "メール");
      await tryText("パスワードは abcd1234 です", "secret", "パスワードの書き込み");
      await tryText("管理人のパスワードは admin-pass-1", "secret", "管理人の合言葉そのもの");
      await tryText("site password long は「site-password-long」", "secret", "サイトの合言葉そのもの");
      const stored = await poll(a, 0);
      eq(stored.msgs, [], tag + "止めたものは保存されない");
      // 軽い悪口は確認 → 確認すれば送れる
      sec(3);
      const nd = await err(say(a, "バカだなあ"));
      eq([nd.code, nd.status], ["nudge", 409], tag + "軽い悪口は確認を求める");
      eq((await poll(a, 0)).msgs, [], tag + "確認前は保存されない");
      sec(3);
      ok((await say(a, "バカだなあ", { confirmed: true })).ok, tag + "確認して送れる");
      eq((await poll(a, 0)).msgs.map((m) => m.x), ["バカだなあ"], tag + "保存された");
      sec(3);
      ok((await say(a, "ばかり食べてる")).ok, tag + "「ばかり」は誤検出しない");
      sec(3);
      ok((await say(a, "ありがとう、ください")).ok, tag + "「ください」は誤検出しない");
    }
    // 警告の積み重ね → お休み(繰り返すほど長く)
    {
      const { chat, adult, say, poll } = build();
      const a = await adult("たろう");
      const bad = async () => { sec(3); return err(say(a, "しね")); };
      let e = await bad(); eq([e.code, e.status], ["severe", 400], tag + "暴言は送れない(1回目)");
      e = await bad(); eq(e.code, "severe", tag + "2回目");
      e = await bad(); eq([e.code, e.extra.auto, /5分/.test(e.message)], ["banned", true, true], tag + "3回目で5分のお休み");
      sec(3);
      e = await err(say(a, "こんにちは")); eq([e.code, /ルール違反が続いた/.test(e.message)], ["banned", true], tag + "お休み中は送れない");
      eq((await poll(a, 0)).ban.auto, true, tag + "お休み中は poll で分かる");
      sec(5 * 60);
      ok((await say(a, "ごめんなさい")).ok, tag + "5分たてば戻れる");
      // 2回目のお休みは30分
      for (let i = 0; i < 2; i++) await bad();
      e = await bad(); eq([e.code, /30分/.test(e.message)], ["banned", true], tag + "繰り返すと30分");
      sec(30 * 60);
      for (let i = 0; i < 2; i++) await bad();
      e = await bad(); eq([e.code, /180分/.test(e.message)], ["banned", true], tag + "さらに繰り返すと3時間");
    }
    // 弾かれ続けるだけでも、短いお休み
    {
      const { chat, adult, say } = build();
      const a = await adult("たろう");
      let last = null;
      for (let i = 0; i < 8; i++) { sec(1); last = await err(say(a, "https://x.example/" + i)); }
      eq([last.code, last.extra.auto], ["banned", true], tag + "止められ続けると、2分のお休み");
    }

    // ===== 部屋の設定・自動のゆっくりモード =====
    {
      const { chat, adult, say, poll, admin } = build();
      const a = await adult("たろう"), b = await adult("はなこ");
      const t = await admin();
      await chat.adminConfig({ token: t, room: "main", patch: { slow: 30 } });
      sec(2);
      await say(a, "ゆっくり1");
      sec(10);
      const e = await err(say(a, "ゆっくり2"));
      eq([e.code, e.extra.retryAfter, /ゆっくりモード/.test(e.message)], ["slow", 30, true], tag + "ゆっくりモードは30秒に1回");
      eq((await poll(b, 0)).cfg.slow, 30, tag + "利用者に見える");
      await chat.adminConfig({ token: t, room: "main", patch: { slow: 0, lock: true } });
      sec(2);
      eq(await code(say(b, "ロック中")), "locked", tag + "ルーム停止中は送れない");
      eq((await poll(b, 0)).cfg.lock, true, tag + "停止中でも読める・状態が分かる");
      await chat.adminConfig({ token: t, room: "main", patch: { lock: false, notice: "ルールを守って楽しく！" } });
      eq((await poll(b, 0)).cfg.notice, "ルールを守って楽しく!", tag + "お知らせ");
      // 管理人が足したことば
      await chat.adminConfig({ token: t, room: "main", patch: { words: ["ぷりん"] } });
      sec(3);
      eq(await code(say(b, "プ リ ン たべた")), "word", tag + "管理人が足したことばで止まる(かな・空白違いも)");
      eq(await code(chat.join({ name: "ぷりん", agree: true, ip: "9.9.9.9" })), "name-word", tag + "名前にも効く");
    }
    {
      // 荒れ度が上がると、一定時間だけ自動でゆっくりモード
      const { chat, adult, say, poll, admin } = build({ limits: { heatLimit: 4 } });
      const us = [await adult("あ"), await adult("い"), await adult("う")];
      for (let i = 0; i < 4; i++) { sec(3); await say(us[i % 3], "バカ" + "ばか".repeat(i), { confirmed: true }); }
      const p = await poll(us[0], 0);
      eq([p.cfg.auto, p.cfg.autoUntil > clock.t], [true, true], tag + "荒れ度が上がると自動でゆっくりモード");
      sec(3);
      ok((await say(us[1], "ふつうの話")).ok, tag + "自動ゆっくりモードが始まったあとの最初の1通は通る");
      sec(3);
      const e = await err(say(us[1], "つづきの話"));
      eq([e.code, e.extra.retryAfter, /荒れ防止/.test(e.message)], ["slow", 10, true], tag + "その後は10秒に1回");
      sec(chat.L.autoSlowSec + 1);
      eq((await poll(us[0], 0)).cfg.auto, false, tag + "5分で自動解除");
      ok((await say(us[1], "つづきの話")).ok, tag + "解除後は通常");
      sec(3);
      ok((await say(us[1], "さらにつづき")).ok, tag + "解除後は2秒間隔に戻る");
    }

    // ===== 通報 =====
    {
      const { chat, join, adult, say, poll, admin } = build();
      const author = await adult("たろう");
      const r = [await join("通報1"), await join("通報2"), await join("通報3")];
      sec(2);
      const m = await say(author, "ちょっと気になる発言");
      const rep = (u, id = m.id) => chat.report({ token: u.token, room: "main", id });
      eq(await code(rep(r[0])), "too-new", tag + "入ったばかりは通報できない");
      sec(chat.L.reportMinAgeSec + 1);
      eq(await code(rep(author)), "self", tag + "自分の発言は通報できない");
      eq((await rep(r[0])).hidden, false, tag + "1人目では隠れない");
      eq((await rep(r[0])).duplicate, true, tag + "同じ人の2回目は数えない");
      eq((await rep(r[1])).hidden, false, tag + "2人目でも隠れない");
      eq((await poll(author, 0)).msgs.length, 1, tag + "まだ見える");
      eq((await rep(r[2])).hidden, true, tag + "3人目で自動的に隠れる");
      const after = await poll(author, 0);
      eq([after.msgs.length, after.hid], [0, [m.id]], tag + "隠れた発言は返らず、隠れたIDが分かる");
      eq(await code(chat.report({ token: r[0].token, room: "main", id: 999 })), "gone", tag + "ない発言");
      // 管理人が戻す → 確認済みになり、再び通報されても自動では隠さない
      const t = await admin();
      const st = await chat.adminState({ token: t, room: "main" });
      eq([st.messages[0].hidden, st.messages[0].reports], [true, 3], tag + "管理画面に、隠れた状態と通報数");
      await chat.adminHide({ token: t, room: "main", id: m.id, hidden: false });
      eq((await poll(author, 0)).msgs.length, 1, tag + "管理人が戻すと見える");
      eq((await rep(r[1])).reviewed, true, tag + "確認済みの発言は、あとから通報されても隠さない");
      eq((await poll(author, 0)).msgs.length, 1, tag + "隠れない");
    }
    {
      // 同じ人の発言が何度も隠れると、お休み
      const { chat, join, adult, say, poll } = build();
      const author = await adult("たろう");
      const rs = [await join("r1"), await join("r2"), await join("r3")];
      sec(chat.L.reportMinAgeSec + 1);
      for (let i = 0; i < 3; i++) {
        sec(3);
        const m = await say(author, "迷惑な発言" + i);
        for (const u of rs) await chat.report({ token: u.token, room: "main", id: m.id });
      }
      eq((await poll(author, 0)).ban !== null, true, tag + "3回隠れると、お休みになる");
    }
    {
      // 通報の連打を止める
      const { chat, join, adult, say } = build({ limits: { reportsPer10m: 3 } });
      const a = await adult("たろう"), r = await adult("通報する人");
      const ids = [];
      for (let i = 0; i < 5; i++) { sec(3); ids.push((await say(a, "発言" + i)).id); }
      const res = [];
      for (const id of ids) res.push(await code(chat.report({ token: r.token, room: "main", id })));
      eq(res, [null, null, null, "report-rate", "report-rate"], tag + "10分に3回まで");
    }

    // ===== 管理人 =====
    {
      const { chat, adult, say, poll, admin } = build();
      eq(await code(chat.adminLogin({ password: "ちがう", ip: "7.7.7.7" })), "admin-bad", tag + "パスワードがちがう");
      for (let i = 0; i < 7; i++) await code(chat.adminLogin({ password: "x" + i, ip: "7.7.7.7" }));
      eq(await code(chat.adminLogin({ password: ADMIN_PW, ip: "7.7.7.7" })), "admin-rate", tag + "総当たりは止まる(正しいパスワードでも)");
      eq(await code(chat.adminLogin({ password: ADMIN_PW, ip: "7.7.7.8" })), null, tag + "別の回線は影響を受けない");
      eq((await chat.adminLogin({ password: ADMIN_PW, ip: "7.7.7.9" })).ok, true, tag + "adminLogin の成功応答は ok: true");
      const t = await admin();
      eq(await code(chat.adminState({ token: "a1.1.x", room: "main" })), "admin-auth", tag + "でたらめな管理トークン");
      eq(await code(chat.adminState({ token: t.slice(0, -2) + "zz", room: "main" })), "admin-auth", tag + "改ざんした管理トークン");
      const user = await adult("たろう");
      eq(await code(chat.adminState({ token: user.token, room: "main" })), "admin-auth", tag + "利用者トークンでは管理できない");
      const m = await say(user, "こんにちは");
      const st = await chat.adminState({ token: t, room: "main" });
      eq([st.messages.length, st.messages[0].uk.length, st.messages[0].hidden], [1, 20, false], tag + "管理画面は端末キー付きで一覧");
      // 非表示 → 復活
      await chat.adminHide({ token: t, room: "main", id: m.id, hidden: true });
      eq((await poll(user, 0)).msgs.length, 0, tag + "非表示にすると利用者から消える");
      const beforeRestore = (await poll(user, 0)).cfg.restoredAt;
      sec(2);
      await chat.adminHide({ token: t, room: "main", id: m.id, hidden: false });
      const afterRestore = await poll(user, 0);
      eq(afterRestore.msgs.length, 1, tag + "戻せる");
      ok(afterRestore.cfg.restoredAt > beforeRestore, tag + "戻すと復活の時刻が進む(読み進めた画面が一覧を取り直せる)");
      eq((await poll(user, m.id)).msgs, [], tag + "after を過ぎた画面には新着として返らない(だから復活の時刻が要る)");
      // お休み・解除
      const uk = st.messages[0].uk;
      eq(await code(chat.adminBan({ token: t, uk: "zz", minutes: 5 })), "bad-uk", tag + "端末キーの形");
      eq(await code(chat.adminBan({ token: t, uk, minutes: 0 })), "bad-minutes", tag + "お休みの長さ(0分)");
      eq(await code(chat.adminBan({ token: t, uk, minutes: 99999 })), "bad-minutes", tag + "お休みの長さ(長すぎ)");
      await chat.adminBan({ token: t, uk, minutes: 10, reason: "テスト" });
      sec(3);
      const e = await err(say(user, "もういちど"));
      eq([e.code, e.extra.auto, /管理人の判断/.test(e.message)], ["banned", false, true], tag + "管理人のお休み");
      eq((await chat.adminState({ token: t, room: "main" })).bans.map((b) => b.uk), [uk], tag + "お休み中の一覧");
      await chat.adminUnban({ token: t, uk });
      ok((await say(user, "もういちど")).ok, tag + "解除すれば送れる");
      eq((await chat.adminState({ token: t, room: "main" })).bans, [], tag + "一覧から消える");
      // 設定の検査
      for (const [patch, label] of [[{ slow: -1 }, "slow<0"], [{ slow: 301 }, "slow>300"], [{ slow: 1.5 }, "slow小数"], [{ reportHide: 0 }, "reportHide=0"], [{ reportHide: 11 }, "reportHide>10"], [{ words: "x" }, "words配列でない"], [{ notice: "あいうえお".repeat(21) }, "notice長い"]])
        eq(await code(chat.adminConfig({ token: t, room: "main", patch })), "bad-config", tag + "設定の検査: " + label);
      eq((await chat.adminConfig({ token: t, room: "main", patch: { words: [" ぷりん ", "ぷりん", "", "abcdefghij".repeat(4)] } })).cfg.words, ["ぷりん"], tag + "ことばは整えて重複・空・長すぎを除く");
      // 全消去
      const before = (await chat.adminState({ token: t, room: "main" })).cfg.clearedAt;
      sec(1);
      await chat.adminClear({ token: t, room: "main" });
      eq((await poll(user, 0)).msgs, [], tag + "全消去");
      ok((await poll(user, 0)).cfg.clearedAt > before, tag + "消去の時刻が進む(画面側が一覧を空にできる)");
      sec(3);
      eq((await say(user, "消したあと")).id, 3, tag + "ID は続きから(画面側の after が壊れない)");
      // 期限切れの管理トークン
      sec(12 * 3600 + 1);
      eq(await code(chat.adminState({ token: t, room: "main" })), "admin-auth", tag + "管理トークンは12時間で切れる");
    }

    // ===== 閉じているとき =====
    {
      const { chat } = build({ closed: "no-admin" });
      for (const [label, p] of [["join", chat.join({ name: "あ", agree: true, ip: "1" })], ["poll", chat.poll({ token: "x", room: "main", after: 0 })], ["send", chat.send({ token: "x", room: "main", text: "a" })], ["adminLogin", chat.adminLogin({ password: ADMIN_PW, ip: "1" })]])
        eq(await code(p), "closed", tag + "準備中のときは使えない: " + label);
    }

    // ===== 保持期間・件数 =====
    {
      const { chat, adult, say, poll } = build({ limits: { keep: 20 } });
      const a = await adult("たろう");
      for (let i = 0; i < 25; i++) { sec(3); await say(a, "発言" + i); }
      const p = await poll(a, 0);
      eq([p.msgs.length, p.msgs[0].id, p.msgs[p.msgs.length - 1].id], [20, 6, 25], tag + "直近 keep 件だけ残る(古いものは消える)");
      sec(25 * 3600);
      eq((await poll(a, 0)).msgs, [], tag + "24時間で消える");
    }

    // ===== 保存先の障害 =====
    {
      const { chat, adult, say, poll } = build();
      const a = await adult("たろう");
      const bad = { exec: async () => { throw new S.StoreError("down"); } };
      const broken = createChat({ store: bad, secret: SECRET, adminPassword: ADMIN_PW, now });
      let e = null;
      try { await broken.poll({ token: a.token, room: "main", after: 0 }); } catch (x) { e = x; }
      eq([e && e.name, e instanceof ChatError], ["StoreError", false], tag + "保存先の障害は StoreError のまま上に伝わる(ルート側で 503 にする)");
    }
  }

  // ===== プライバシー: 保存先の中身に、IP・端末の元ID・トークンが残っていない =====
  {
    clock.t = 1_800_000_000_000; fake.db.clear();
    const store = S.createUpstashStore({ url: fake.url, token: fake.token });
    const chat = createChat({ store, secret: SECRET, adminPassword: ADMIN_PW, now });
    const ip = "203.0.113.77";
    const u = await chat.join({ name: "たろう", agree: true, ip });
    sec(200);
    await chat.send({ token: u.token, room: "main", text: "こんにちは" });
    await chat.adminLogin({ password: ADMIN_PW, ip });
    const dump = JSON.stringify([...fake.db.entries()].map(([k, e]) => [k, e.v instanceof Set ? [...e.v] : e.v]));
    const deviceId = u.token.split(".")[1];
    ok(!dump.includes(ip), "保存先に IP アドレスがそのまま残らない");
    ok(!dump.includes(deviceId) && !dump.includes(u.token), "保存先に、端末の元ID・トークンが残らない");
    ok(!dump.includes(ADMIN_PW), "保存先に管理人のパスワードが残らない");
    const keys = [...fake.db.keys()];
    ok(keys.every((k) => k.startsWith("wkc:")), "保存先のキーはすべて wkc: で始まる(他の用途と混ざらない)");
    ok([...fake.db.entries()].filter(([k, e]) => k.startsWith("wkc:nd:") || k.startsWith("wkc:al:")).every(([k, e]) => e.exp > 0 && e.exp - clock.t <= 3600 * 1000), "回線ごとのカウンターは1時間以内に消える");
  }

  await fake.close();
  console.log(`chat-service OK: ${n} checks`);
}
main().catch((e) => { console.log("FAIL:", e.stack.split("\n").slice(0, 6).join("\n")); process.exit(1); });
