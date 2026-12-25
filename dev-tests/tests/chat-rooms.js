// チャットの「部屋」機能(全体チャットのほかに、利用者が作れる DM・グループ)のテスト。
// server/chat/service.js の createRoom / joinRoom / myRooms / leaveRoom / renameRoom / roomInvite / adminRooms と、
// poll / send / report / admin系 が、部屋のメンバーかどうか・DMかどうかを正しく見ていることを確かめる。
// 同じシナリオを、メモリ版の保存先と Upstash 版(偽サーバー)の両方で流す。
// 使い方: node chat-rooms.js <ソースの絶対パス>
"use strict";
const path = require("path"), assert = require("assert");
const { createFakeUpstash } = require("./fake-upstash.js");
const SRC = path.resolve(process.argv[2] || "../src");
const { createChat, ChatError } = require(path.join(SRC, "server/chat/service.js"));
const S = require(path.join(SRC, "server/chat/store.js"));

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m + " => " + JSON.stringify(a)); };
const SECRET = "s".repeat(40), ADMIN_PW = "admin-pass-1";

async function code(p) { try { await p; return null; } catch (e) { if (e instanceof ChatError) return e.code; throw e; } }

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
      const chat = createChat({ store, secret: SECRET, adminPassword: ADMIN_PW, secrets: [], now, ...over });
      const join = async (name, ip = "203.0.113.5") => chat.join({ token: null, name, agree: true, ip });
      const admin = async () => (await chat.adminLogin({ password: ADMIN_PW, ip: "198.51.100.9" })).token;
      return { chat, join, admin };
    };

    // ===== 作成 =====
    {
      const { chat, join } = build();
      const a = await join("たろう");
      eq(await code(chat.createRoom({ token: a.token, type: "dm", name: "x" })), null, tag + "DMは作れる(nameは無視される)");
    }
    {
      const { chat, join } = build();
      const a = await join("たろう");
      eq(await code(chat.createRoom({ token: a.token, type: "voice" })), "bad-type", tag + "種類が不正だと作れない");
      eq(await code(chat.createRoom({ token: null, type: "group", name: "部活" })), "need-join", tag + "トークンが無いと作れない");
      ok(await code(chat.createRoom({ token: a.token, type: "group", name: "" })) !== null, tag + "グループ名が空だと作れない");
      eq(await code(chat.createRoom({ token: a.token, type: "group", name: "ab".repeat(13) })), "name-long", tag + "グループ名が長すぎると作れない");
      eq(await code(chat.createRoom({ token: a.token, type: "group", name: "しね" })), "name-word", tag + "グループ名に暴言は使えない");
      eq(await code(chat.createRoom({ token: a.token, type: "group", name: "管理人" })), "name-reserved", tag + "なりすましのグループ名は不可");

      const g = await chat.createRoom({ token: a.token, type: "group", name: "ゲーム部" });
      eq(g.room.type, "group", tag + "グループが作れる"); eq(g.room.memberCount, 1, tag + "最初は作った本人だけ");
      ok(g.room.mine, tag + "作った本人には mine:true"); ok(typeof g.invite === "string" && g.invite.length >= 8, tag + "招待コードが発行される");

      const dm = await chat.createRoom({ token: a.token, type: "dm" });
      eq(dm.room.type, "dm", tag + "DMが作れる"); eq(dm.room.name, "", tag + "DM自体に名前は無い(作成直後)");
    }

    // ===== 参加(招待コード) =====
    {
      const { chat, join } = build();
      const a = await join("たろう"), b = await join("はなこ"), c2 = await join("さぶろう");
      const g = await chat.createRoom({ token: a.token, type: "group", name: "ゲーム部" });
      eq(await code(chat.joinRoom({ token: b.token, code: "ぜんぜんちがう" })), "bad-code", tag + "でたらめなコードは使えない");
      const j = await chat.joinRoom({ token: b.token, code: g.invite });
      eq(j.room.memberCount, 2, tag + "参加すると人数が増える");
      const again = await chat.joinRoom({ token: b.token, code: g.invite });
      ok(again.ok && again.already === true, tag + "すでにいる部屋に同じコードで参加しても壊れない(already)");
      eq(await code(chat.joinRoom({ token: null, code: g.invite })), "need-join", tag + "名前を決めていない人は参加できない");

      // DMは2人まで
      const dm = await chat.createRoom({ token: a.token, type: "dm" });
      await chat.joinRoom({ token: b.token, code: dm.invite });
      eq(await code(chat.joinRoom({ token: c2.token, code: dm.invite })), "bad-code", tag + "DMが満員になると、同じコードはもう使えない(消える)");
    }
    {
      // グループの人数上限(小さい上限で確認)
      const { chat, join } = build({ limits: { groupCap: 2 } });
      const a = await join("たろう"), b = await join("はなこ"), c2 = await join("さぶろう");
      const g = await chat.createRoom({ token: a.token, type: "group", name: "少人数" });
      const inv2 = await chat.roomInvite({ token: a.token, room: g.room.id }); // まだ1人なので、別の招待コードも作れる
      await chat.joinRoom({ token: b.token, code: g.invite }); // これで2人(上限いっぱい)
      eq(await code(chat.joinRoom({ token: c2.token, code: inv2.code })), "room-full", tag + "グループも上限を超えると、別の招待コードでも入れない");
    }
    {
      // 作れる・入れる部屋の数の上限
      const { chat, join } = build({ limits: { maxRoomsPerUser: 2 } });
      const a = await join("たろう");
      await chat.createRoom({ token: a.token, type: "group", name: "1" });
      await chat.createRoom({ token: a.token, type: "group", name: "2" });
      eq(await code(chat.createRoom({ token: a.token, type: "group", name: "3" })), "too-many-rooms", tag + "作れる部屋の数には上限がある");
    }

    // ===== 一覧(myRooms) =====
    {
      const { chat, join } = build();
      const a = await join("たろう"), b = await join("はなこ");
      const base = await chat.myRooms({ token: a.token });
      eq(base.rooms, [{ id: "main", type: "main", name: "ひろば", memberCount: null, mine: false }], tag + "最初は全体チャットだけ");

      const g = await chat.createRoom({ token: a.token, type: "group", name: "ゲーム部" });
      const dm = await chat.createRoom({ token: a.token, type: "dm" });
      await chat.joinRoom({ token: b.token, code: dm.invite });
      const list = await chat.myRooms({ token: a.token });
      const names = list.rooms.map((r) => r.name);
      ok(names.includes("ゲーム部"), tag + "作ったグループが一覧に出る");
      ok(names.includes("はなこ"), tag + "DMは相手の名前で表示される");

      // 相手が名前を変えたら、一覧の表示も変わる(保存はしていないので毎回取り直す)
      sec(400); // 名前変更の待ち時間を過ぎる
      await chat.join({ token: b.token, name: "はなこ2", agree: true, ip: "203.0.113.6" });
      const list2 = await chat.myRooms({ token: a.token });
      ok(list2.rooms.map((r) => r.name).includes("はなこ2"), tag + "相手が名前を変えると、DMの表示名も変わる");
    }

    // ===== メンバーだけが読み書きできる =====
    {
      const { chat, join } = build();
      const a = await join("たろう"), outsider = await join("よそもの");
      const g = await chat.createRoom({ token: a.token, type: "group", name: "ひみつ" });
      eq(await code(chat.poll({ token: outsider.token, room: g.room.id, after: 0 })), "not-member", tag + "メンバーでない人は読めない");
      eq(await code(chat.send({ token: outsider.token, room: g.room.id, text: "やあ", confirmed: true })), "not-member", tag + "メンバーでない人は送れない");
      const s = await chat.send({ token: a.token, room: g.room.id, text: "やあ", confirmed: true });
      ok(s.ok, tag + "メンバーは送れる");
      eq(await code(chat.report({ token: outsider.token, room: g.room.id, id: s.id })), "not-member", tag + "メンバーでない人は通報もできない");
      eq(await code(chat.poll({ token: a.token, room: "ないぶや" })), "no-room", tag + "存在しない部屋は no-room");
    }
    {
      // 部屋ごとに設定(ゆっくりモードなど)が独立していること。
      // (「続けて送れるまでの間隔」そのものは利用者ごとに全部屋共通の決まりなので、
      //  確かめるときは「他の利用者・他の部屋には、この部屋の設定が及んでいないか」を見る)
      const { chat, join, admin } = build();
      const a = await join("たろう"), b = await join("はなこ"), c2 = await join("さぶろう");
      sec(1000);
      const g = await chat.createRoom({ token: a.token, type: "group", name: "部屋A" });
      await chat.joinRoom({ token: b.token, code: g.invite });
      const tok = await admin();
      await chat.adminConfig({ token: tok, room: g.room.id, patch: { slow: 30 } });
      await chat.send({ token: a.token, room: g.room.id, text: "1通目", confirmed: true });
      eq(await code(chat.send({ token: a.token, room: g.room.id, text: "2通目", confirmed: true })), "slow", tag + "この部屋だけゆっくりモード");
      const mainOk = await chat.send({ token: c2.token, room: "main", text: "別の人は平気", confirmed: true });
      ok(mainOk.ok, tag + "グループのゆっくりモードは、他の部屋・他の利用者には及ばない(設定は部屋ごと)");
    }

    // ===== 退出 =====
    {
      const { chat, join } = build();
      const a = await join("たろう"), b = await join("はなこ");
      eq(await code(chat.leaveRoom({ token: a.token, room: "main" })), "cant-leave", tag + "全体チャットからは抜けられない");
      const g = await chat.createRoom({ token: a.token, type: "group", name: "部屋" });
      await chat.joinRoom({ token: b.token, code: g.invite });
      const left = await chat.leaveRoom({ token: b.token, room: g.room.id });
      ok(left.ok, tag + "抜けられる");
      ok(!(await chat.myRooms({ token: b.token })).rooms.some((r) => r.id === g.room.id), tag + "抜けると一覧から消える");
      eq((await chat.myRooms({ token: a.token })).rooms.find((r) => r.id === g.room.id).memberCount, 1, tag + "残った方の人数は減る");
      // 最後の1人が抜けると、部屋ごと消える
      await chat.leaveRoom({ token: a.token, room: g.room.id });
      eq(await code(chat.poll({ token: a.token, room: g.room.id, after: 0 })), "no-room", tag + "誰もいなくなった部屋は消える");
    }

    // ===== 名前の変更(グループのみ) =====
    {
      const { chat, join } = build();
      const a = await join("たろう");
      const g = await chat.createRoom({ token: a.token, type: "group", name: "まえの名前" });
      const dm = await chat.createRoom({ token: a.token, type: "dm" });
      eq(await code(chat.renameRoom({ token: a.token, room: dm.room.id, name: "だめ" })), "cant-rename", tag + "DMの名前は変えられない");
      eq(await code(chat.renameRoom({ token: a.token, room: "main", name: "だめ" })), "cant-rename", tag + "全体チャットの名前も変えられない");
      const r = await chat.renameRoom({ token: a.token, room: g.room.id, name: "あたらしい名前" });
      eq(r.room.name, "あたらしい名前", tag + "グループの名前を変えられる");
      eq(await code(chat.renameRoom({ token: a.token, room: g.room.id, name: "しね" })), "name-word", tag + "名前変更にも、ことばのチェックがかかる");
    }

    // ===== 招待コードの作り直し =====
    {
      const { chat, join } = build();
      const a = await join("たろう"), b = await join("はなこ");
      const g = await chat.createRoom({ token: a.token, type: "group", name: "部屋" });
      eq(await code(chat.roomInvite({ token: b.token, room: g.room.id })), "not-member", tag + "メンバーでないと招待コードは作れない");
      const inv = await chat.roomInvite({ token: a.token, room: g.room.id });
      ok(inv.ok && typeof inv.code === "string", tag + "メンバーなら招待コードを作れる");
      eq(await code(chat.roomInvite({ token: a.token, room: "main" })), "cant-invite", tag + "全体チャットの招待コードは作れない(不要)");
    }

    // ===== 管理人: グループは見える、DMは見えない =====
    {
      const { chat, join, admin } = build();
      const a = await join("たろう"), b = await join("はなこ");
      const g = await chat.createRoom({ token: a.token, type: "group", name: "グループA" });
      const dm = await chat.createRoom({ token: a.token, type: "dm" });
      await chat.joinRoom({ token: b.token, code: dm.invite });
      await chat.send({ token: a.token, room: g.room.id, text: "グループでの発言", confirmed: true });
      await chat.send({ token: b.token, room: dm.room.id, text: "DMでの発言", confirmed: true }); // 別の利用者で送る(aは直前の送信直後で、続けて送れないため)

      const tok = await admin();
      const list = await chat.adminRooms({ token: tok });
      const ids = list.rooms.map((r) => r.id);
      ok(ids.includes("main"), tag + "管理人の部屋一覧に全体チャットがある");
      ok(ids.includes(g.room.id), tag + "管理人の部屋一覧にグループがある");
      ok(!ids.includes(dm.room.id), tag + "管理人の部屋一覧にDMは出てこない(一覧にすら無い)");

      const st = await chat.adminState({ token: tok, room: g.room.id });
      ok(st.messages.some((m) => m.x === "グループでの発言"), tag + "管理人はグループの発言を見られる");
      for (const fn of ["adminState", "adminHide", "adminConfig", "adminClear"]) {
        const args = fn === "adminHide" ? { token: tok, room: dm.room.id, id: 1, hidden: true }
          : fn === "adminConfig" ? { token: tok, room: dm.room.id, patch: { lock: true } }
          : { token: tok, room: dm.room.id };
        eq(await code(chat[fn](args)), "dm-forbidden", tag + fn + ": DMには管理人の操作が一切できない");
      }
      // 管理人でなければ、そもそも adminRooms も呼べない
      eq(await code(chat.adminRooms({ token: "にせもの" })), "admin-auth", tag + "管理人でない人は部屋一覧を見られない");
    }
    {
      // グループが無人になって消えると、管理人の一覧からも消える
      const { chat, join, admin } = build();
      const a = await join("たろう");
      const g = await chat.createRoom({ token: a.token, type: "group", name: "消える部屋" });
      const tok = await admin();
      ok((await chat.adminRooms({ token: tok })).rooms.some((r) => r.id === g.room.id), tag + "作った直後は一覧にある");
      await chat.leaveRoom({ token: a.token, room: g.room.id });
      ok(!(await chat.adminRooms({ token: tok })).rooms.some((r) => r.id === g.room.id), tag + "誰もいなくなると管理人の一覧からも消える");
    }
  }

  await fake.close();
  console.log("chat-rooms OK " + n);
}
main().catch((e) => { console.log("NG:", e && e.stack || e); process.exit(1); });
