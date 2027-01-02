"use strict";
// チャット。ページ(/chat, /chat/admin)と JSON の API(/chat/api/...)。
// どれもサイトのログインの内側にある(server.js の門番を通る)。端末の目印は Authorization ヘッダで送るので、Cookie を使わない
// (別サイトの iframe の中でも動く / 別サイトからの勝手な送信に使われない)。
const express = require("express");
const { ChatError } = require("../server/chat/service.js");
const { StoreError } = require("../server/chat/store.js");
const chatEnv = require("../server/chat/index.js");

const router = express.Router();

const RULES = [
    "やさしい言葉で話そう。人を傷つける言葉や悪口は使いません。",
    "本名・住所・電話番号・学校名・メール・SNSのIDなど、個人情報は書きません。",
    "リンクや画像は送れません。連絡先の交換もしません。",
    "同じことを何度も送ったり、荒らしたりしません。",
    "困ったら、発言の「︙」から通報できます。管理人が見ます。",
    "ルールを守れないと、自動で書き込めなくなったり、管理人が止めたりすることがあります。",
];
const CLOSED_HINT = {
    "no-secret": "設置者向け: 環境変数 SESSION_SECRET(32文字以上)が必要です。",
    "no-admin": "設置者向け: 環境変数 CHAT_ADMIN_PASSWORD(8文字以上)を設定すると、チャットが使えるようになります。",
    "needs-store": "設置者向け: このホスティング(サーバーレス)では、保存先として Upstash Redis(REST)が必要です。UPSTASH_REDIS_REST_URL と UPSTASH_REDIS_REST_TOKEN を設定してください。",
};

const page = (view) => (req, res) => {
    const { chat, closed } = chatEnv.get();
    res.set("Cache-Control", "no-store");
    res.render(view, { closed, hint: closed ? CLOSED_HINT[closed] || "" : "", rules: RULES, roomName: chat.rooms.main, limits: { maxChars: chat.L.maxChars, nameMax: chat.L.nameMax, groupNameMax: chat.L.groupNameMax } });
};
router.get("/", page("chat/index"));
// 通知を出すためだけの Service Worker(Android の Chrome は、これ経由でないと通知できない)。押したらチャットへ戻る
router.get("/sw.js", (req, res) => res.type("application/javascript").set({ "Cache-Control": "no-cache", "Service-Worker-Allowed": "/chat" }).send(
    'self.addEventListener("push", function (e) { e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (l) { var open = l.some(function (w) { return w.visibilityState === "visible"; }); return self.registration.showNotification("わかめトーク", { body: "新しいメッセージがあります", tag: "wkt-push", silent: open }); })); }); ' +
    'self.addEventListener("notificationclick", function (e) { e.notification.close(); e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (l) { var c = l.filter(function (w) { return new URL(w.url).pathname === "/chat"; })[0]; return c ? c.focus() : clients.openWindow("/chat"); })); });'));
router.get("/admin", page("chat/admin"));

// ---- API ----
const api = express.Router();
api.use((req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
api.use(express.json({ limit: "8kb" }));

const bearer = (req) => {
    const h = req.get("authorization") || "";
    return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
};
const str = (v) => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));

function fail(res, e) {
    if (e instanceof ChatError) return res.status(e.status).json({ ok: false, code: e.code, message: e.message, ...e.extra });
    if (e instanceof StoreError) {
        console.error("[chat] store:", e.message); // トークンやURLは StoreError のメッセージに入れていない
        return res.status(503).json({ ok: false, code: "store", message: "ただいま混み合っています。少し待ってから、もう一度お試しください。" });
    }
    console.error("[chat] unexpected:", e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : e);
    return res.status(500).json({ ok: false, code: "error", message: "うまく動きませんでした。少し待ってから、もう一度お試しください。" });
}
const handle = (fn) => async (req, res) => {
    try { res.json(await fn(chatEnv.get().chat, req)); } catch (e) { fail(res, e); }
};

api.post("/join", handle((chat, req) => chat.join({ token: bearer(req), name: req.body.name, agree: req.body.agree, ip: chatEnv.clientIp(req) })));
api.get("/poll", handle((chat, req) => chat.poll({ token: bearer(req), room: str(req.query.room), after: str(req.query.after), read: str(req.query.read) })));
api.post("/send", handle((chat, req) => chat.send({ token: bearer(req), room: str(req.body.room), text: req.body.text, confirmed: req.body.confirmed === true, re: req.body.re })));
api.post("/unsend", handle((chat, req) => chat.unsend({ token: bearer(req), room: str(req.body.room), id: req.body.id })));
api.post("/report", handle((chat, req) => chat.report({ token: bearer(req), room: str(req.body.room), id: req.body.id })));

// ---- 部屋(DM・グループ) ----
api.get("/push-key", handle((chat, req) => chat.pushKey({ token: bearer(req) })));
api.post("/push", handle((chat, req) => chat.pushSet({ token: bearer(req), endpoint: str(req.body.endpoint), on: req.body.on !== false })));
api.get("/rooms", handle((chat, req) => chat.myRooms({ token: bearer(req) })));
api.post("/rooms/create", handle((chat, req) => chat.createRoom({ token: bearer(req), type: str(req.body.type), name: req.body.name, desc: req.body.desc })));
api.post("/rooms/join", handle((chat, req) => chat.joinRoom({ token: bearer(req), code: str(req.body.code) })));
api.get("/rooms/open", handle((chat, req) => chat.openRooms({ token: bearer(req) })));
api.post("/rooms/open/join", handle((chat, req) => chat.joinOpen({ token: bearer(req), room: str(req.body.room) })));
api.post("/rooms/dm", handle((chat, req) => chat.startDm({ token: bearer(req), room: str(req.body.room), id: req.body.id })));
api.post("/rooms/dm/setting", handle((chat, req) => chat.setDm({ token: bearer(req), off: req.body.off === true })));
api.post("/rooms/dm/unblock", handle((chat, req) => chat.unblock({ token: bearer(req), tag: str(req.body.tag) })));
api.post("/rooms/kick", handle((chat, req) => chat.kick({ token: bearer(req), room: str(req.body.room), id: req.body.id })));
const where = (req) => ({ token: bearer(req), room: str(req.body.room) });
api.get("/board", handle((chat, req) => chat.board({ token: bearer(req), room: str(req.query.room) })));
api.post("/pin", handle((chat, req) => chat.pin({ ...where(req), id: req.body.id })));
api.post("/poll-new", handle((chat, req) => chat.pollCreate({ ...where(req), q: req.body.q, opts: req.body.opts })));
api.post("/poll-vote", handle((chat, req) => chat.pollVote({ ...where(req), n: req.body.n })));
api.post("/poll-close", handle((chat, req) => chat.pollClose(where(req))));
api.post("/admin/board-clear", handle((chat, req) => chat.adminBoardClear({ token: bearer(req) })));
api.post("/react", handle((chat, req) => chat.react({ token: bearer(req), room: str(req.body.room), id: req.body.id, kind: req.body.kind })));
api.post("/rooms/leave", handle((chat, req) => chat.leaveRoom({ token: bearer(req), room: str(req.body.room) })));
api.post("/rooms/rename", handle((chat, req) => chat.renameRoom({ token: bearer(req), room: str(req.body.room), name: req.body.name })));
api.post("/rooms/invite", handle((chat, req) => chat.roomInvite({ token: bearer(req), room: str(req.body.room) })));

api.post("/admin/login", handle((chat, req) => chat.adminLogin({ password: req.body.password, ip: chatEnv.clientIp(req) })));
api.get("/admin/state", handle((chat, req) => chat.adminState({ token: bearer(req), room: str(req.query.room) })));
api.post("/admin/hide", handle((chat, req) => chat.adminHide({ token: bearer(req), room: str(req.body.room), id: req.body.id, hidden: req.body.hidden })));
api.post("/admin/ban", handle((chat, req) => chat.adminBan({ token: bearer(req), uk: req.body.uk, minutes: req.body.minutes, reason: req.body.reason })));
api.post("/admin/unban", handle((chat, req) => chat.adminUnban({ token: bearer(req), uk: req.body.uk })));
api.post("/admin/config", handle((chat, req) => chat.adminConfig({ token: bearer(req), room: str(req.body.room), patch: req.body.patch })));
api.post("/admin/clear", handle((chat, req) => chat.adminClear({ token: bearer(req), room: str(req.body.room) })));
api.post("/admin/delete-room", handle((chat, req) => chat.adminDelete({ token: bearer(req), room: str(req.body.room) })));
const gunworld = require("../server/gunworld/count.js");
api.get("/admin/gunworld", handle(async (chat, req) => { chat.adminCheck({ token: bearer(req) }); return { ok: true, rooms: gunworld.list() }; }));
api.post("/admin/gunworld/kick", handle(async (chat, req) => { chat.adminCheck({ token: bearer(req) }); return { ok: gunworld.kick(Number(req.body.id)) }; }));
api.get("/admin/rooms", handle((chat, req) => chat.adminRooms({ token: bearer(req) })));

// JSON が壊れている・大きすぎるときも、HTML ではなく JSON で返す
const shogaRank = require("../server/shoga-rank.js");
api.get("/admin/shoga", handle(async (chat, req) => { chat.adminCheck({ token: bearer(req) }); return { ok: true, list: await shogaRank.adminList() }; }));
api.post("/admin/shoga/remove", handle(async (chat, req) => { chat.adminCheck({ token: bearer(req) }); return { ok: await shogaRank.remove(req.body.key) }; }));
api.use((err, req, res, next) => {
    if (err && (err.type === "entity.parse.failed" || err.type === "entity.too.large")) {
        return res.status(err.status || 400).json({ ok: false, code: "bad-request", message: "送信の形式が正しくありません。" });
    }
    return fail(res, err);
});
api.use((req, res) => res.status(404).json({ ok: false, code: "not-found", message: "見つかりません。" }));

router.use("/api", api);
module.exports = router;
