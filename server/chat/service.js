"use strict";
// チャットの中核。保存先(store)・秘密鍵・時計を外から受け取るので、時間を進めたテストができる。
//
// 荒れを防ぐ仕組み(全部ここに集めてある):
//   入口   : ルールへの同意 / 名前の検査(なりすまし語・URL・個人情報・暴言) / 名前に端末由来の目印(#a3f9) / 名前変更の待ち時間
//            新しい端末を、同じ回線から短時間にたくさん作れない
//   発言   : 文字数・行数 / URL・連絡先交換への誘い・個人情報・パスワードの書き込みを止める / 暴言は送れず警告 /
//            軽い悪口は「言い方、だいじょうぶ？」と一度確認 / 連投・同文の連投を止める / 入ったばかりの間はゆっくり
//   自動   : 警告が重なると時間つきでお休み(繰り返すほど長く) / 荒れ度が上がると一定時間ゆっくりモード
//   周り   : 通報(別々の人が一定数でその発言を自動で隠す。管理人が戻した発言は隠さない)
//   管理人 : 発言の非表示・復活 / 端末ごとのお休み(期限つき) / ゆっくりモード・ルーム停止 / ことばの追加 / お知らせ / 全消去
//   部屋   : 最初からある「全体チャット」(main)のほかに、利用者どうしが DM(2人だけ) と グループ(名前つき・複数人) を作れる。
//            どちらも招待コード(1回使うと消える)で増やす。管理人は「全体チャット」と「グループ」は見られるが、DMは見られない
//            (部屋の一覧にも出てこない)。管理人の見分け方(管理人ページのパスワード)は、環境変数 CHAT_ADMIN_PASSWORD のまま
//   保存   : 発言は直近の分だけ・24時間で消える。IP は保存しない(日替わりの鍵でハッシュ化した値を、1時間だけカウンターに使う)。
//            DM・グループの部屋そのもの(名前・メンバー)は、使われない状態が続くと自動で消える(既定60日)
const crypto = require("crypto");
const T = require("./text.js");

const DEFAULT_LIMITS = {
    keep: 200, ttlSec: 86400, maxChars: 200, maxLines: 3, nameMax: 12,
    burstN: 4, burstSec: 10, baseGap: 2, probationSec: 180, probationGap: 8, autoSlowGap: 10, autoSlowSec: 300,
    heatLimit: 6, heatTtl: 180, rejLimit: 6, coolSec: 120, strikeLimit: 3, strikeTtl: 600,
    timeouts: [300, 1800, 10800], timeoutWindow: 86400,
    renameCooldownSec: 300, userTtlSec: 30 * 86400,
    reportHide: 3, reportMinAgeSec: 60, reportsPer10m: 10, hiddenForTimeout: 3, reportTtl: 86400,
    newDevicesPerHour: 30, adminLoginPer15m: 8, adminTokenSec: 12 * 3600, cacheMs: 1000, rawMax: 2000,
    groupNameMax: 24, dmCap: 2, groupCap: 50, openCap: 100, openMax: 50, openPerDay: 2, directPerDay: 5, blockTtlSec: 365 * 86400, dmReportSec: 7 * 86400, dmReportKeep: 100, descMax: 60, reactPerMin: 30, reactions: ["👍", "❤️", "😂", "😮"], maxRoomsPerUser: 30, roomTtlSec: 60 * 86400, inviteTtlSec: 30 * 86400,
};

const DEFAULT_CFG = { slow: 0, lock: false, words: [], reportHide: 3, autoUntil: 0, notice: "", clearedAt: 0, restoredAt: 0 };

class ChatError extends Error {
    constructor(status, code, message, extra) {
        super(message);
        this.name = "ChatError";
        this.status = status;
        this.code = code;
        this.extra = extra || {};
    }
}

const MSG = {
    needJoin: "名前を決めてから入ってください。",
    locked: "いま、管理人がチャットをお休みにしています。",
    empty: "メッセージを入力してください。",
    long: "長すぎます(200文字までです)。",
    lines: "改行が多すぎます(3行までです)。",
    emoji: "絵文字が多すぎます。",
    repeat: "同じ文字ばかりのメッセージは送れません。",
    url: "リンク(URL)は送れません。",
    contact: "連絡先やSNSの交換は、ここではできません。",
    secret: "パスワードなど、ひみつのことばは書き込めません。",
    pii: "電話番号・メール・住所・IDなど、個人情報らしきものは送れません。",
    word: "その言葉は、このチャットでは使えません。",
    severe: "人を傷つける言葉や、ふさわしくない言葉は送れません。",
    nudge: "ちょっと強い言い方になっていませんか？ このまま送るか、書き直してください。",
    rate: "短い時間にたくさん送りすぎです。少し待ってね。",
    dup: "同じ内容は、続けて送れません。",
};
const PII_MSG = { password: MSG.secret };

const b64 = (buf) => Buffer.from(buf).toString("base64url");

const { validEndpoint, vapidKeys, sendPush } = require("./push.js");

function createChat({ pusher = sendPush, store, secret, adminPassword, secrets = [], closed = null, now = Date.now, limits = {}, rooms = { main: "ひろば" } }) {
    const L = { ...DEFAULT_LIMITS, ...limits };
    const hmac = (label) => crypto.createHmac("sha256", secret).update(label).digest();
    const kToken = hmac("chat/token/v1"), kUser = hmac("chat/user/v1"), kAdmin = hmac("chat/admin/v1");
    const sign = (key, s) => b64(crypto.createHmac("sha256", key).update(s).digest()).slice(0, 32);
    const safeEq = (a, b) => {
        const x = Buffer.from(String(a)), y = Buffer.from(String(b));
        return x.length === y.length && crypto.timingSafeEqual(x, y);
    };
    const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();

    const K = {
        push: (uk) => `wkc:push:${uk}`, reads: (r) => `wkc:rd:${r}`, seq: (r) => `wkc:seq:${r}`, msgs: (r) => `wkc:m:${r}`, hid: (r) => `wkc:hid:${r}`, ok: (r) => `wkc:ok:${r}`,
        rep: (r, id) => `wkc:rep:${r}:${id}`, reported: (r) => `wkc:reported:${r}`, cfg: (r) => `wkc:cfg:${r}`, heat: (r) => `wkc:heat:${r}`,
        u: (uk) => `wkc:u:${uk}`, ban: (uk) => `wkc:ban:${uk}`, bans: () => "wkc:bans", strike: (uk) => `wkc:strike:${uk}`,
        tcount: (uk) => `wkc:tcount:${uk}`, rej: (uk) => `wkc:rej:${uk}`, rl: (uk) => `wkc:rl:${uk}`, gap: (uk) => `wkc:gap:${uk}`,
        dup: (uk, h) => `wkc:dup:${uk}:${h}`, nd: (iph) => `wkc:nd:${iph}`, al: (iph) => `wkc:al:${iph}`, rr: (uk) => `wkc:rr:${uk}`, hc: (uk) => `wkc:hc:${uk}`,
        room: (id) => `wkc:room:${id}`, invite: (code) => `wkc:invite:${code}`, urooms: (uk) => `wkc:urooms:${uk}`, groups: () => "wkc:groups", opens: () => "wkc:opens", oc: (uk) => `wkc:oc:${uk}`, dc: (uk) => `wkc:dc:${uk}`, block: (uk) => `wkc:block:${uk}`, nodm: (uk) => `wkc:nodm:${uk}`, dmrep: () => "wkc:dmrep", used: (r) => `wkc:used:${r}`, lock: (r) => `wkc:lock:${r}`, re: (r) => `wkc:re:${r}`, rc: (uk) => `wkc:rc:${uk}`,
    };

    const exec = (ops) => store.exec(ops);
    const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
    const ex = async (op) => (await exec([op]))[0];

    function assertOpen() {
        if (closed) throw new ChatError(503, "closed", "チャットは、いま準備中です。", { reason: closed });
    }

    // ---- 端末の目印(トークン) ----
    const userKey = (deviceId) => crypto.createHmac("sha256", kUser).update(deviceId).digest("hex").slice(0, 20);
    const tagOf = (uk) => uk.slice(0, 4);
    const signToken = (deviceId) => `c1.${deviceId}.${sign(kToken, "c1." + deviceId)}`;
    function parseToken(token) {
        if (typeof token !== "string" || token.length > 120) return null;
        const m = /^c1\.([A-Za-z0-9_-]{16,40})\.([A-Za-z0-9_-]{32})$/.exec(token);
        if (!m || !safeEq(sign(kToken, "c1." + m[1]), m[2])) return null;
        const uk = userKey(m[1]);
        return { deviceId: m[1], uk, tag: tagOf(uk) };
    }
    function need(token) {
        const me = parseToken(token);
        if (!me) throw new ChatError(401, "need-join", MSG.needJoin);
        return me;
    }
    // 部屋は「全体チャット」(main、固定)と、利用者が作る DM・グループ(保存先に実体がある)の2種類
    const randomId = (bytes) => b64(crypto.randomBytes(bytes));
    const isPair = (type) => type === "dm" || type === "direct"; // dm=個別(招待コード) / direct=DM(許可なし)
    const roomCap = (type) => (isPair(type) ? L.dmCap : type === "open" ? L.openCap : L.groupCap);
    async function loadRoom(id) {
        const r = id === undefined || id === null || id === "" ? "main" : String(id);
        if (r === "main") return { id: "main", type: "main", name: rooms.main, members: null };
        if (!/^[A-Za-z0-9_-]{10,24}$/.test(r)) throw new ChatError(404, "no-room", "その部屋はありません。");
        const room = parse(await ex({ op: "get", key: K.room(r) }));
        if (!room) throw new ChatError(404, "no-room", "その部屋はありません。");
        return room;
    }
    function requireMember(room, uk) {
        if (room.type !== "main" && !room.members.includes(uk)) throw new ChatError(403, "not-member", "このチャットのメンバーではありません。");
    }
    function forbidDm(room) {
        if (isPair(room.type)) throw new ChatError(403, "dm-forbidden", "個別チャットとDMは、管理人も見られません。");
    }
    // 部屋の参加者を書き換える処理は、1つずつ順に行う(同時に参加しても漏れないように)
    async function withRoom(id, fn) {
        const key = K.lock(String(id));
        for (let i = 0; i < 40; i++) {
            if ((await ex({ op: "incr", key, ttl: 5 })) === 1) {
                try { return await fn(); } finally { await ex({ op: "del", key }); }
            }
            await new Promise((ok) => setTimeout(ok, 25 + Math.random() * 75));
        }
        throw new ChatError(429, "busy", "部屋が混み合っています。もう一度お試しください。");
    }
    async function saveRoom(room) { await ex({ op: "set", key: K.room(room.id), value: JSON.stringify(room), ttl: L.roomTtlSec }); }
    const roomView = (room, uk) => ({ id: room.id, type: room.type, name: room.name, memberCount: room.members.length, mine: room.createdBy === uk });

    // IP は保存しない。日替わりの鍵でハッシュ化した値を、短時間のカウンターにだけ使う
    const ipHash = (ip) => {
        const day = Math.floor(now() / 86400000);
        return crypto.createHmac("sha256", hmac("chat/ip/" + day)).update(String(ip || "unknown")).digest("hex").slice(0, 16);
    };

    // ---- 部屋の状態(少しの間だけ手元に置いて、保存先への問い合わせを減らす) ----
    const cache = new Map(), pending = new Map(), epoch = new Map();
    const invalidate = (r) => { cache.delete(r); epoch.set(r, (epoch.get(r) || 0) + 1); pending.delete(r); };
    const readCfg = (raw) => ({ ...DEFAULT_CFG, ...(parse(raw) || {}) });
    // 同時に何人も読みに来ても、保存先への問い合わせは1回にまとめる。書き込みの前に始めた読み取りの結果は、キャッシュに入れない
    function snapshot(r, { fresh = false } = {}) {
        const c = cache.get(r);
        if (!fresh && c && now() - c.at < L.cacheMs) return Promise.resolve(c);
        if (!fresh && pending.has(r)) return pending.get(r);
        const startEpoch = epoch.get(r) || 0;
        const p = (async () => {
            const [list, hid, cfgRaw, reRaw] = await exec([{ op: "range", key: K.msgs(r), n: L.keep }, { op: "smembers", key: K.hid(r) }, { op: "get", key: K.cfg(r) }, { op: "smembers", key: K.re(r) }]);
            const re = {}; // {発言の番号: [種類ごとの数]}
            for (const x of reRaw) { const [id, i] = x.split(":"); (re[id] ||= L.reactions.map(() => 0))[i]++; }
            const msgs = list.map(parse).filter((m) => m && Number.isInteger(m.id)); // 新しい順
            const snap = { at: now(), msgs, re, hidden: new Set(hid.map(String)), cfg: readCfg(cfgRaw) };
            if ((epoch.get(r) || 0) === startEpoch) cache.set(r, snap);
            return snap;
        })();
        if (!fresh) {
            pending.set(r, p);
            const done = () => { if (pending.get(r) === p) pending.delete(r); };
            p.then(done, done);
        }
        return p;
    }
    async function writeCfg(r, cfg) {
        await ex({ op: "set", key: K.cfg(r), value: JSON.stringify(cfg) });
        invalidate(r);
    }
    const publicCfg = (cfg) => ({
        lock: cfg.lock, slow: cfg.slow, auto: cfg.autoUntil > now(), autoUntil: cfg.autoUntil > now() ? cfg.autoUntil : 0,
        notice: cfg.notice, clearedAt: cfg.clearedAt, restoredAt: cfg.restoredAt,
    });
    const pub = (m) => ({ id: m.id, t: m.t, n: m.n, g: m.g, x: m.x, ...(m.re ? { re: m.re } : {}) });

    // ---- お休み(ban)・警告(strike)・荒れ度(heat) ----
    function banInfo(raw) {
        const b = parse(raw);
        return b && b.until > now() ? b : null;
    }
    function throwBanned(b) {
        const min = Math.max(1, Math.ceil((b.until - now()) / 60000));
        const who = b.by === "admin" ? "管理人の判断で" : "ルール違反が続いたため";
        throw new ChatError(403, "banned", `${who}、あと${min}分ほど、書き込みをお休みしています。`, { until: b.until, auto: b.by !== "admin" });
    }
    async function ban(uk, secs, reason, by) {
        const until = now() + secs * 1000;
        await exec([
            { op: "set", key: K.ban(uk), value: JSON.stringify({ until, reason, by }), ttl: secs },
            { op: "sadd", key: K.bans(), member: uk, ttl: 7 * 86400 },
        ]);
        return until;
    }
    async function timeout(uk, reason) {
        const c = await ex({ op: "incr", key: K.tcount(uk), ttl: L.timeoutWindow });
        const secs = L.timeouts[Math.min(c, L.timeouts.length) - 1];
        await ban(uk, secs, reason, "auto");
        return secs;
    }
    async function addStrike(uk, reason) {
        const s = await ex({ op: "incr", key: K.strike(uk), ttl: L.strikeTtl });
        if (s < L.strikeLimit) return 0;
        await ex({ op: "del", key: K.strike(uk) });
        return timeout(uk, reason);
    }
    async function bumpHeat(r, weight) {
        const h = await ex({ op: "incr", key: K.heat(r), ttl: L.heatTtl, by: weight });
        if (h < L.heatLimit) return;
        const cfg = readCfg(await ex({ op: "get", key: K.cfg(r) }));
        if (cfg.autoUntil > now()) return;
        cfg.autoUntil = now() + L.autoSlowSec * 1000;
        await writeCfg(r, cfg);
    }

    // ---- 入室・名前変更 ----
    async function join({ token, name, agree, ip }) {
        assertOpen();
        if (agree !== true) throw new ChatError(400, "agree", "ルールに同意してから入ってください。");
        const main = await snapshot("main");
        const chk = T.checkName(name, { maxChars: L.nameMax, extraWords: main.cfg.words });
        if (!chk.ok) throw new ChatError(400, chk.code, chk.reason);

        let me = token ? parseToken(token) : null;
        if (!me) {
            const c = await ex({ op: "incr", key: K.nd(ipHash(ip)), ttl: 3600 });
            if (c > L.newDevicesPerHour) throw new ChatError(429, "too-many-devices", "この回線からの新しい参加が多すぎます。しばらくしてからもう一度お試しください。");
            const deviceId = b64(crypto.randomBytes(16));
            const uk = userKey(deviceId);
            me = { deviceId, uk, tag: tagOf(uk) };
        }
        const [banRaw, userRaw] = await exec([{ op: "get", key: K.ban(me.uk) }, { op: "get", key: K.u(me.uk) }]);
        const b = banInfo(banRaw);
        if (b) throwBanned(b);
        const prev = parse(userRaw);
        if (prev && prev.name !== chk.name && now() - prev.nameAt < L.renameCooldownSec * 1000) {
            const min = Math.ceil((L.renameCooldownSec * 1000 - (now() - prev.nameAt)) / 60000);
            throw new ChatError(429, "rename-cooldown", `名前を変えられるのは、あと${min}分後です。`);
        }
        const user = { name: chk.name, joinedAt: prev ? prev.joinedAt : now(), nameAt: prev && prev.name === chk.name ? prev.nameAt : now() };
        await ex({ op: "set", key: K.u(me.uk), value: JSON.stringify(user), ttl: L.userTtlSec });
        return { ok: true, token: signToken(me.deviceId), name: user.name, tag: me.tag };
    }

    // ---- 読み取り ----
    async function poll({ token, room, after, read }) {
        assertOpen();
        const me = need(token);
        const rr = await loadRoom(room);
        requireMember(rr, me.uk);
        const r = rr.id;
        const a = Number.isInteger(Number(after)) && Number(after) > 0 ? Number(after) : 0;
        const [snap, banRaw, readRaw] = await Promise.all([snapshot(r), ex({ op: "get", key: K.ban(me.uk) }), ex({ op: "get", key: K.reads(r) })]);
    // 既読: 各自がどこまで見たか(発言の番号)を部屋ごとに1つにまとめる。返すのは番号だけで、誰かは返さない。
    // 同時の書き込みで消えても、次の読み取りで書き直される
    const reads = parse(readRaw) || {};
    const upto = Math.min(Number(read) || 0, snap.msgs.length ? snap.msgs[0].id : 0);
    if (upto > (reads[me.uk] || 0)) {
      reads[me.uk] = upto;
      const uks = Object.keys(reads);
      if (uks.length > 300) delete reads[uks.reduce((x, y) => (reads[x] <= reads[y] ? x : y))];
      await ex({ op: "set", key: K.reads(r), value: JSON.stringify(reads), ttl: L.roomTtlSec });
    }
    const readers = Object.keys(reads).filter((uk) => uk !== me.uk && (r === "main" || rr.members.includes(uk))).map((uk) => reads[uk]);
        const b = banInfo(banRaw);
        const oldest = snap.msgs.length ? snap.msgs[snap.msgs.length - 1].id : 0;
        const msgs = snap.msgs.filter((m) => m.id > a && !snap.hidden.has(String(m.id))).reverse().map(pub);
        const hid = [...snap.hidden].map(Number).filter((id) => id >= oldest);
        return { ok: true, msgs, hid, reads: readers, re: snap.re, cfg: publicCfg(snap.cfg), ban: b ? { until: b.until, auto: b.by !== "admin" } : null, now: now() };
    }

    // ---- 発言 ----
    async function send({ token, room, text, confirmed, re }) {
        assertOpen();
        const me = need(token);
        const rr = await loadRoom(room);
        requireMember(rr, me.uk);
        const r = rr.id;
        if (typeof text !== "string" || text.length > L.rawMax) throw new ChatError(400, "long", MSG.long);

        const [banRaw, userRaw] = await exec([{ op: "get", key: K.ban(me.uk) }, { op: "get", key: K.u(me.uk) }]);
        const b = banInfo(banRaw);
        if (b) throwBanned(b);
        const user = parse(userRaw);
        if (!user) throw new ChatError(401, "need-join", MSG.needJoin);
        const snap = await snapshot(r);
        const cfg = snap.cfg;
        if (cfg.lock) throw new ChatError(403, "locked", MSG.locked);

        const body = T.clean(text, { multiline: true });
        const shape = T.shapeProblem(body, { maxChars: L.maxChars, maxLines: L.maxLines });
        if (shape) throw new ChatError(400, shape, MSG[shape]);

        // 内容の検査。止めたものは保存されない。止めた回数が増えると、短いお休みが入る
        const stop = async (code, message, { strike = false } = {}) => {
            const rej = await ex({ op: "incr", key: K.rej(me.uk), ttl: 120 });
            let secs = 0;
            if (strike) secs = await addStrike(me.uk, code);
            if (!secs && rej > L.rejLimit) {
                secs = L.coolSec;
                await ban(me.uk, secs, "cool", "auto");
            }
            if (strike) await bumpHeat(r, 2);
            if (secs) throw new ChatError(403, "banned", `${message} 止められることが続いたので、${Math.ceil(secs / 60)}分ほどお休みです。`, { until: now() + secs * 1000, auto: true });
            throw new ChatError(400, code, message);
        };
        // 説明が正確になるよう、より具体的なもの(合言葉・個人情報)から順に見る(メールアドレスは「リンク」ではなく「個人情報」として止める)
        if (T.containsSecret(body, secrets)) await stop("secret", MSG.secret);
        const pii = T.piiKind(body);
        if (pii) await stop(pii === "password" ? "secret" : "pii", PII_MSG[pii] || MSG.pii);
        if (T.hasUrl(body)) await stop("url", MSG.url);
        if (T.solicitsContact(body)) await stop("contact", MSG.contact);
        if (T.adminWordHit(body, cfg.words)) await stop("word", MSG.word);
        if (T.severeHit(body)) await stop("severe", MSG.severe, { strike: true });
        const mild = Boolean(T.mildHit(body));
        if (mild && confirmed !== true) throw new ChatError(409, "nudge", MSG.nudge);

        // 速さの制限(「いま入ったばかり」「ゆっくりモード」「自動ゆっくり」のうち、いちばん長い間隔を使う)
        const probation = now() - user.joinedAt < L.probationSec * 1000;
        const auto = cfg.autoUntil > now();
        const gap = Math.max(L.baseGap, cfg.slow, probation ? L.probationGap : 0, auto ? L.autoSlowGap : 0);
        const [burst, gapCount] = await exec([
            { op: "incr", key: K.rl(me.uk), ttl: L.burstSec },
            { op: "incr", key: K.gap(me.uk), ttl: gap },
        ]);
        if (gapCount > 1) {
            const why = cfg.slow >= gap && cfg.slow > L.baseGap ? "ゆっくりモードのため" : auto && L.autoSlowGap >= gap ? "荒れ防止で、いまだけ" : probation && L.probationGap >= gap ? "入ったばかりの間は" : "続けては";
            throw new ChatError(429, "slow", `${why}、${gap}秒に1回しか送れません。`, { retryAfter: gap });
        }
        if (burst > L.burstN) throw new ChatError(429, "rate", MSG.rate, { retryAfter: L.burstSec });
        const dup = await ex({ op: "incr", key: K.dup(me.uk, T.textHash(body)), ttl: 60 });
        if (dup > 1) throw new ChatError(429, "dup", MSG.dup);

        const id = await ex({ op: "incr", key: K.seq(r), ttl: 30 * 86400 });
        const msg = { id, t: now(), uk: me.uk, n: user.name, g: me.tag, x: body, m: mild ? 1 : 0 };
        if (snap.msgs.some((x) => x.id === Number(re) && !snap.hidden.has(String(x.id)))) msg.re = Number(re);
        await ex({ op: "push", key: K.msgs(r), value: JSON.stringify(msg), max: L.keep, ttl: L.ttlSec });
        invalidate(r);
        // 使っている部屋は消えないようにする(1日に1回、期限を延ばす)
        if (r !== "main" && (await ex({ op: "incr", key: K.used(r), ttl: 86400 })) === 1) {
            await exec([K.room(r), ...rr.members.map(K.urooms)].map((key) => ({ op: "expire", key, ttl: L.roomTtlSec })));
        }
        if (mild) await bumpHeat(r, 1);
        if (r !== "main") await pushMembers(rr.members, me.uk).catch(() => {}); // 通知の失敗で送信は失敗させない
    return { ok: true, id, t: msg.t };
    }

// ほかの機能(ガンワールド)の名前も、同じ禁止語で確認する
  async function checkPlayerName(name) {
    const main = await snapshot("main");
    return T.checkName(name, { maxChars: 10, extraWords: main.cfg.words });
  }

  // ほかの管理機能(ガンワールド)用の本人確認
  function adminCheck({ token }) { adminAuth(token); }

  // ---- 閉じていても届く通知 ----
  const vapid = vapidKeys(secret);
  async function pushKey({ token }) { assertOpen(); need(token); return { ok: true, key: vapid.publicKey }; }
  async function pushSet({ token, endpoint, on }) {
    assertOpen(); const me = need(token);
    if (!validEndpoint(endpoint)) throw new ChatError(400, "bad-endpoint", "通知の登録先が正しくありません。");
    await ex(on ? { op: "set", key: K.push(me.uk), value: endpoint, ttl: L.userTtlSec } : { op: "del", key: K.push(me.uk) });
    return { ok: true };
  }
  async function pushMembers(members, from) {
    const others = members.filter((u) => u !== from).slice(0, 50);
    if (!others.length) return;
    const got = await exec(others.flatMap((uk) => [{ op: "get", key: K.push(uk) }, { op: "sismember", key: K.block(uk), member: from }]));
    await Promise.allSettled(others.map(async (uk, i) => {
      const endpoint = got[i * 2];
      if (!endpoint || Number(got[i * 2 + 1]) || got[i * 2 + 1] === true || !validEndpoint(endpoint)) return;
      const status = await pusher(endpoint, vapid);
      if (status === 404 || status === 410) await ex({ op: "del", key: K.push(uk) });
    }));
  }

  // ---- 通報 ----
    async function report({ token, room, id }) {
        assertOpen();
        const me = need(token);
        const rr = await loadRoom(room);
        requireMember(rr, me.uk);
        const r = rr.id;
        const mid = Number(id);
        if (!Number.isInteger(mid) || mid <= 0) throw new ChatError(400, "bad-id", "対象の発言が見つかりません。");
        const [userRaw, restored, already] = await exec([
            { op: "get", key: K.u(me.uk) }, { op: "sismember", key: K.ok(r), member: mid }, { op: "sismember", key: K.hid(r), member: mid },
        ]);
        const user = parse(userRaw);
        if (!user) throw new ChatError(401, "need-join", MSG.needJoin);
        if (now() - user.joinedAt < L.reportMinAgeSec * 1000) throw new ChatError(403, "too-new", "入ってから少し経つと、通報できるようになります。");
        const used = await ex({ op: "incr", key: K.rr(me.uk), ttl: 600 });
        if (used > L.reportsPer10m) throw new ChatError(429, "report-rate", "通報が続いています。少し時間をおいてください。");
        const snap = await snapshot(r);
        const m = snap.msgs.find((x) => x.id === mid);
        if (!m) throw new ChatError(404, "gone", "その発言は、もう見つかりません。");
        if (m.uk === me.uk) throw new ChatError(400, "self", "自分の発言は通報できません。");
        // DM: 管理人は部屋を見られないので、通報された発言だけを写して届ける(1人の通報で届く)
        if (rr.type === "direct") {
            const first = await ex({ op: "sadd", key: K.rep(r, mid), member: me.uk, ttl: L.reportTtl });
            if (!first.added) return { ok: true, duplicate: true };
            const copy = { at: now(), t: m.t, uk: m.uk, n: m.n, g: m.g, x: m.x, by: `${user.name}#${me.tag}` };
            await ex({ op: "push", key: K.dmrep(), value: JSON.stringify(copy), max: L.dmReportKeep, ttl: L.dmReportSec });
            return { ok: true, hidden: false };
        }
        if (restored) return { ok: true, reviewed: true };
        const { added, size } = await ex({ op: "sadd", key: K.rep(r, mid), member: me.uk, ttl: L.reportTtl });
        if (!added) return { ok: true, duplicate: true };
        await ex({ op: "sadd", key: K.reported(r), member: mid, ttl: L.reportTtl });
        const threshold = snap.cfg.reportHide || L.reportHide;
        let hidden = already;
        if (size >= threshold && !already) {
            await ex({ op: "sadd", key: K.hid(r), member: mid, ttl: L.ttlSec });
            invalidate(r);
            hidden = true;
            // 同じ人の発言が何度も隠されたら、お休みにする
            const hc = await ex({ op: "incr", key: K.hc(m.uk), ttl: 86400 });
            if (hc >= L.hiddenForTimeout) { await ex({ op: "del", key: K.hc(m.uk) }); await timeout(m.uk, "reports"); }
            await bumpHeat(r, 2);
        }
        return { ok: true, hidden };
    }

    // ---- 管理人 ----
    const signAdmin = (exp) => `a1.${exp}.${sign(kAdmin, "a1." + exp)}`;
    async function adminLogin({ password, ip }) {
        assertOpen();
        const tries = await ex({ op: "incr", key: K.al(ipHash(ip)), ttl: 900 });
        if (tries > L.adminLoginPer15m) throw new ChatError(429, "admin-rate", "試行が多すぎます。15分ほど待ってください。");
        if (typeof password !== "string" || password.length > 200 || !crypto.timingSafeEqual(sha(password), sha(adminPassword))) {
            throw new ChatError(401, "admin-bad", "パスワードがちがいます。");
        }
        const exp = now() + L.adminTokenSec * 1000;
        return { ok: true, token: signAdmin(exp), exp };
    }
    // サイトのログイン画面から管理者として入る。回数制限は、呼ぶ側(POST /login)のもの
    function adminSession(password) {
        if (closed || typeof password !== "string" || !crypto.timingSafeEqual(sha(password), sha(adminPassword))) return null;
        return signAdmin(now() + L.adminTokenSec * 1000);
    }
    function adminAuth(token) {
        const m = typeof token === "string" ? /^a1\.(\d{10,16})\.([A-Za-z0-9_-]{32})$/.exec(token) : null;
        if (!closed && m && Number(m[1]) > now() && safeEq(sign(kAdmin, "a1." + m[1]), m[2])) return true;
        throw new ChatError(401, "admin-auth", "管理人のログインが必要です。");
    }
    const needUk = (uk) => {
        if (typeof uk !== "string" || !/^[0-9a-f]{20}$/.test(uk)) throw new ChatError(400, "bad-uk", "対象の端末が正しくありません。");
        return uk;
    };

    async function adminState({ token, room }) {
        adminAuth(token);
        const rr = await loadRoom(room);
        forbidDm(rr);
        const r = rr.id;
        const snap = await snapshot(r, { fresh: true });
        const ids = snap.msgs.map((m) => m.id);
        const [reportedIds, banUks] = await exec([{ op: "smembers", key: K.reported(r) }, { op: "smembers", key: K.bans() }]);
        const rset = new Set(reportedIds.map(Number));
        const counts = await exec(ids.filter((id) => rset.has(id)).slice(0, 100).map((id) => ({ op: "scard", key: K.rep(r, id) })));
        const cmap = new Map(ids.filter((id) => rset.has(id)).slice(0, 100).map((id, i) => [id, counts[i]]));
        const banRaws = await exec(banUks.slice(0, 50).map((uk) => ({ op: "get", key: K.ban(uk) })));
        const bans = banUks.slice(0, 50).map((uk, i) => ({ uk, ...banInfo(banRaws[i]) })).filter((b) => b.until);
        const dmReports = (await ex({ op: "range", key: K.dmrep(), n: L.dmReportKeep })).map(parse).filter((d) => d && now() - d.at < L.dmReportSec * 1000);
        const messages = snap.msgs.map((m) => ({ id: m.id, t: m.t, uk: m.uk, n: m.n, g: m.g, x: m.x, m: m.m, hidden: snap.hidden.has(String(m.id)), reports: cmap.get(m.id) || 0 })); // 新しい順
        return { ok: true, messages, dmReports, cfg: snap.cfg, auto: snap.cfg.autoUntil > now(), bans, now: now(), limits: { reportHide: L.reportHide } };
    }
    async function adminHide({ token, room, id, hidden }) {
        adminAuth(token);
        const rr = await loadRoom(room);
        forbidDm(rr);
        const r = rr.id;
        const mid = Number(id);
        if (!Number.isInteger(mid) || mid <= 0) throw new ChatError(400, "bad-id", "対象の発言が正しくありません。");
        if (hidden === false) {
            // 戻した発言は「確認済み」にして、あとから通報されても自動では隠さない
            await exec([{ op: "srem", key: K.hid(r), member: mid }, { op: "sadd", key: K.ok(r), member: mid, ttl: L.ttlSec }]);
            // すでに先まで読み進めた画面には、戻した発言は新着として届かない。復活の時刻を変えて、画面が一覧を取り直せるようにする
            const cfg = readCfg(await ex({ op: "get", key: K.cfg(r) }));
            cfg.restoredAt = now();
            await writeCfg(r, cfg);
        } else {
            await ex({ op: "sadd", key: K.hid(r), member: mid, ttl: L.ttlSec });
        }
        invalidate(r);
        return { ok: true };
    }
    async function adminBan({ token, uk, minutes, reason }) {
        adminAuth(token);
        needUk(uk);
        const min = Number(minutes);
        if (!Number.isInteger(min) || min < 1 || min > 43200) throw new ChatError(400, "bad-minutes", "お休みの長さは1分〜30日で指定してください。");
        const until = await ban(uk, min * 60, String(reason || "admin").slice(0, 60), "admin");
        return { ok: true, until };
    }
    async function adminUnban({ token, uk }) {
        adminAuth(token);
        needUk(uk);
        await exec([{ op: "del", key: K.ban(uk) }, { op: "srem", key: K.bans(), member: uk }, { op: "del", key: K.strike(uk) }, { op: "del", key: K.tcount(uk) }, { op: "del", key: K.rej(uk) }, { op: "del", key: K.hc(uk) }]);
        return { ok: true };
    }
    async function adminConfig({ token, room, patch }) {
        adminAuth(token);
        const rr = await loadRoom(room);
        forbidDm(rr);
        const r = rr.id;
        const p = patch && typeof patch === "object" ? patch : {};
        const cfg = readCfg(await ex({ op: "get", key: K.cfg(r) }));
        const bad = (m) => { throw new ChatError(400, "bad-config", m); };
        if (p.slow !== undefined) { const v = Number(p.slow); if (!Number.isInteger(v) || v < 0 || v > 300) bad("ゆっくりモードは0〜300秒で指定してください。"); cfg.slow = v; }
        if (p.lock !== undefined) cfg.lock = p.lock === true;
        if (p.reportHide !== undefined) { const v = Number(p.reportHide); if (!Number.isInteger(v) || v < 1 || v > 10) bad("自動で隠す通報の数は1〜10で指定してください。"); cfg.reportHide = v; }
        if (p.words !== undefined) {
            if (!Array.isArray(p.words) || p.words.length > 100) bad("ことばは100個までです。");
            cfg.words = [...new Set(p.words.map((w) => T.clean(String(w))).filter((w) => w && T.codePoints(w) <= 30))];
        }
        if (p.notice !== undefined) { const v = T.clean(String(p.notice)); if (T.codePoints(v) > 100) bad("お知らせは100文字までです。"); cfg.notice = v; }
        if (p.autoOff === true) cfg.autoUntil = 0;
        await writeCfg(r, cfg);
        return { ok: true, cfg };
    }
    async function adminClear({ token, room }) {
        adminAuth(token);
        const rr = await loadRoom(room);
        forbidDm(rr);
        const r = rr.id;
        const cfg = readCfg(await ex({ op: "get", key: K.cfg(r) }));
        cfg.clearedAt = now();
        await exec([{ op: "del", key: K.msgs(r) }, { op: "del", key: K.hid(r) }, { op: "del", key: K.reported(r) }, { op: "del", key: K.ok(r) }]);
        await writeCfg(r, cfg);
        return { ok: true };
    }

    // ---- 部屋(DM・グループ)の作成・参加・一覧・退出 ----
    // 入っている(名前を決めた)人かどうかを確かめる。部屋を作る・入る・招待コードを作るのに必要
    async function requireJoined(uk) {
        if (!parse(await ex({ op: "get", key: K.u(uk) }))) throw new ChatError(401, "need-join", MSG.needJoin);
    }
    async function newInvite(roomId) {
        const code = randomId(8); // 12文字(base64url)。他の部屋のIDとは別の名前空間(wkc:invite:)なので十分
        await ex({ op: "set", key: K.invite(code), value: roomId, ttl: L.inviteTtlSec });
        return code;
    }
    async function newRoomId() {
        for (let i = 0; i < 5; i++) {
            const cand = randomId(9); // 12文字(base64url)
            if (!(await ex({ op: "get", key: K.room(cand) }))) return cand;
        }
        throw new ChatError(500, "error", "部屋を作れませんでした。もう一度お試しください。");
    }
    // DM: 発言を選んで、相手の許可なしに始める。相手の端末の目印は画面に渡さない(発言の番号から引く)
    async function startDm({ token, room, id }) {
        assertOpen();
        const me = need(token);
        await requireJoined(me.uk);
        const b = banInfo(await ex({ op: "get", key: K.ban(me.uk) }));
        if (b) throwBanned(b);
        const from = await loadRoom(room);
        requireMember(from, me.uk);
        const m = (await snapshot(from.id)).msgs.find((x) => x.id === Number(id));
        if (!m) throw new ChatError(404, "gone", "その発言は、もう見つかりません。");
        if (m.uk === me.uk) throw new ChatError(400, "self", "自分にはDMを送れません。");
        const mine = await ex({ op: "smembers", key: K.urooms(me.uk) });
        const found = (await exec(mine.map((rid) => ({ op: "get", key: K.room(rid) })))).map(parse)
            .find((r) => r && r.type === "direct" && r.members.includes(me.uk) && r.members.includes(m.uk));
        if (found) return { ok: true, room: { ...roomView(found, me.uk), name: m.n } };
        const [blocked, off, user, theirs] = await exec([
            { op: "sismember", key: K.block(m.uk), member: me.uk }, { op: "get", key: K.nodm(m.uk) },
            { op: "get", key: K.u(m.uk) }, { op: "scard", key: K.urooms(m.uk) },
        ]);
        // 理由は分けずに返す(ブロックされたことが、相手に分からないように)
        if (blocked || off || !user || theirs >= L.maxRoomsPerUser) throw new ChatError(403, "dm-refused", "この人には、いまDMを送れません。");
        if (mine.length >= L.maxRoomsPerUser) throw new ChatError(429, "too-many-rooms", "作れる・入れる部屋の数が上限です。要らない部屋から抜けてください。");
        if ((await ex({ op: "incr", key: K.dc(me.uk), ttl: 86400 })) > L.directPerDay) throw new ChatError(429, "dm-rate", `新しい相手にDMできるのは、1日${L.directPerDay}人までです。`);
        const dm = { id: await newRoomId(), type: "direct", name: "", members: [me.uk, m.uk], createdBy: me.uk, createdAt: now() };
        await saveRoom(dm);
        await exec([
            ...dm.members.map((uk) => ({ op: "sadd", key: K.urooms(uk), member: dm.id, ttl: L.roomTtlSec })),
            { op: "srem", key: K.block(me.uk), member: m.uk }, // 自分から送ったら、ブロックは解除
        ]);
        return { ok: true, room: { ...roomView(dm, me.uk), name: m.n } };
    }
    async function setDm({ token, off }) {
        assertOpen();
        const me = need(token);
        await requireJoined(me.uk);
        await ex(off === true ? { op: "set", key: K.nodm(me.uk), value: "1", ttl: L.blockTtlSec } : { op: "del", key: K.nodm(me.uk) });
        return { ok: true, dmOff: off === true };
    }
    async function unblock({ token, tag }) {
        assertOpen();
        const me = need(token);
        const uks = (await ex({ op: "smembers", key: K.block(me.uk) })).filter((uk) => tagOf(uk) === tag);
        await exec(uks.map((uk) => ({ op: "srem", key: K.block(me.uk), member: uk })));
        return { ok: true };
    }
    // 部屋を作った人だけが、発言を選んで、その人を追い出せる(グループ・オープン)
    async function kick(a) {
        assertOpen();
        need(a.token);
        return withRoom(a.room, () => kickLocked(a));
    }
    async function kickLocked({ token, room, id }) {
        assertOpen();
        const me = need(token);
        const r = await loadRoom(room);
        requireMember(r, me.uk);
        if (isPair(r.type) || r.createdBy !== me.uk) throw new ChatError(403, "not-owner", "追い出せるのは、部屋を作った人だけです。");
        const m = (await snapshot(r.id)).msgs.find((x) => x.id === Number(id));
        if (!m || m.uk === me.uk) throw new ChatError(404, "gone", "その人は、追い出せません。");
        r.members = r.members.filter((uk) => uk !== m.uk);
        r.kicked = [...new Set([...(r.kicked || []), m.uk])].slice(-200);
        await saveRoom(r);
        await ex({ op: "srem", key: K.urooms(m.uk), member: r.id });
        return { ok: true };
    }
    async function react({ token, room, id, kind }) {
        assertOpen();
        const me = need(token);
        const rr = await loadRoom(room);
        requireMember(rr, me.uk);
        const b = banInfo(await ex({ op: "get", key: K.ban(me.uk) }));
        if (b) throwBanned(b);
        const snap = await snapshot(rr.id);
        if (snap.cfg.lock) throw new ChatError(403, "locked", MSG.locked);
        const mid = Number(id), i = Number(kind);
        if (!snap.msgs.some((x) => x.id === mid) || !Number.isInteger(i) || !L.reactions[i]) throw new ChatError(404, "gone", "その発言は、もう見つかりません。");
        if ((await ex({ op: "incr", key: K.rc(me.uk), ttl: 60 })) > L.reactPerMin) throw new ChatError(429, "rate", MSG.rate);
        const member = `${mid}:${i}:${me.uk}`;
        const on = !(await ex({ op: "sismember", key: K.re(rr.id), member }));
        await ex(on ? { op: "sadd", key: K.re(rr.id), member, ttl: L.ttlSec } : { op: "srem", key: K.re(rr.id), member });
        invalidate(rr.id);
        return { ok: true, on };
    }
    // 自分の発言の取り消し。みんなの画面から消える(管理人の画面には「非表示」として残る)
    async function unsend({ token, room, id }) {
        assertOpen();
        const me = need(token);
        const rr = await loadRoom(room);
        requireMember(rr, me.uk);
        const m = (await snapshot(rr.id)).msgs.find((x) => x.id === Number(id));
        if (!m || m.uk !== me.uk) throw new ChatError(404, "gone", "その発言は、取り消せません。");
        await ex({ op: "sadd", key: K.hid(rr.id), member: String(m.id), ttl: L.ttlSec });
        invalidate(rr.id);
        return { ok: true };
    }
    // ---- 投票とピン留め(部屋ごとに1つずつ) ----
    const boardKey = (r) => `wkc:board:${r}`;
    async function boardCtx(token, room) {
        assertOpen();
        const me = need(token);
        const rr = await loadRoom(room);
        requireMember(rr, me.uk);
        // ピン留めできるのは、部屋を作った人と個別チャットの2人。ひろばは管理ページの「お知らせ」を使う
        return { me, rr, canPin: rr.type !== "main" && (isPair(rr.type) || rr.createdBy === me.uk) };
    }
    async function boardWrite({ me, rr }, fn) {
        const b = banInfo(await ex({ op: "get", key: K.ban(me.uk) }));
        if (b) throwBanned(b);
        const snap = await snapshot(rr.id);
        if (snap.cfg.lock) throw new ChatError(403, "locked", MSG.locked);
        if ((await ex({ op: "incr", key: `wkc:bd:${me.uk}`, ttl: 60 })) > 20) throw new ChatError(429, "rate", MSG.rate);
        return withRoom("board-" + rr.id, async () => {
            const data = parse(await ex({ op: "get", key: boardKey(rr.id) })) || {};
            await fn(data, snap);
            await ex({ op: "set", key: boardKey(rr.id), value: JSON.stringify(data), ttl: L.roomTtlSec });
            return { ok: true };
        });
    }
    async function board({ token, room }) {
        const { me, rr, canPin } = await boardCtx(token, room);
        const data = parse(await ex({ op: "get", key: boardKey(rr.id) })) || {};
        const snap = await snapshot(rr.id), cleared = snap.cfg.clearedAt || 0;
        const p = data.pin && data.pin.at > cleared && !snap.hidden.has(String(data.pin.id)) ? { n: data.pin.n, x: data.pin.x } : null;
        const v = data.poll && data.poll.at > cleared ? data.poll : null;
        const votes = v ? Object.values(v.votes) : [];
        return { ok: true, canPin, pin: p, poll: v ? { q: v.q, opts: v.opts, counts: v.opts.map((_, i) => votes.filter((x) => x === i).length), my: v.votes[me.uk] ?? null, open: v.open, canClose: v.by === me.uk || canPin } : null };
    }
    async function pin({ token, room, id }) {
        const c = await boardCtx(token, room);
        if (!c.canPin) throw new ChatError(403, "not-owner", "ピン留めできるのは、部屋を作った人だけです。");
        return boardWrite(c, (data, snap) => {
            if (id === null) { delete data.pin; return; }
            const m = snap.msgs.find((x) => x.id === Number(id) && !snap.hidden.has(String(x.id)));
            if (!m) throw new ChatError(404, "gone", "その発言は、もう見つかりません。");
            const v = pub(m);
            data.pin = { id: m.id, n: v.n, x: v.x, at: now() };
        });
    }
    async function pollCreate({ token, room, q, opts }) {
        const c = await boardCtx(token, room);
        const words = (await snapshot("main")).cfg.words;
        const check = (s) => {
            const t = T.clean(String(s || ""));
            if (!t || T.codePoints(t) > 40) throw new ChatError(400, "long", "質問と選択肢は、1〜40文字で入力してください。");
            if (T.containsSecret(t, secrets) || T.piiKind(t) || T.hasUrl(t) || T.solicitsContact(t) || T.adminWordHit(t, words) || T.severeHit(t) || T.mildHit(t)) throw new ChatError(400, "bad-poll", "使えない言葉が入っています。");
            return t;
        };
        const question = check(q), list = (Array.isArray(opts) ? opts : []).map(check);
        if (list.length < 2 || list.length > 4) throw new ChatError(400, "bad-poll", "選択肢は2〜4個にしてください。");
        return boardWrite(c, (data, snap) => {
            const v = data.poll;
            if (v && v.open && v.at > (snap.cfg.clearedAt || 0) && now() - v.at < 86400000) throw new ChatError(409, "poll-open", "いまの投票が締め切られてから作れます。");
            data.poll = { q: question, opts: list, votes: {}, by: c.me.uk, open: true, at: now() };
        });
    }
    async function pollVote({ token, room, n }) {
        const c = await boardCtx(token, room);
        return boardWrite(c, (data) => {
            const v = data.poll, i = Number(n);
            if (!v || !v.open || !Number.isInteger(i) || i < 0 || i >= v.opts.length) throw new ChatError(404, "gone", "その投票には、入れられません。");
            v.votes[c.me.uk] = i;
        });
    }
    async function pollClose({ token, room }) {
        const c = await boardCtx(token, room);
        return boardWrite(c, (data) => {
            if (!data.poll || (data.poll.by !== c.me.uk && !c.canPin)) throw new ChatError(403, "not-owner", "締め切れるのは、投票を作った人だけです。");
            data.poll.open = false;
        });
    }
    async function adminBoardClear({ token }) { adminAuth(token); await ex({ op: "del", key: boardKey("main") }); return { ok: true }; }
    async function createRoom({ token, type, name, desc }) {
        assertOpen();
        const me = need(token);
        if (!["dm", "group", "open"].includes(type)) throw new ChatError(400, "bad-type", "部屋の種類が正しくありません。");
        await requireJoined(me.uk);
        const count = await ex({ op: "scard", key: K.urooms(me.uk) });
        if (count >= L.maxRoomsPerUser) throw new ChatError(429, "too-many-rooms", "作れる・入れる部屋の数が上限です。要らない部屋から抜けてください。");
        let roomName = "";
        if (type !== "dm") {
            const main = await snapshot("main");
            const chk = T.checkName(name, { maxChars: L.groupNameMax, extraWords: main.cfg.words });
            if (!chk.ok) throw new ChatError(400, chk.code, chk.reason);
            roomName = chk.name;
        }
        let about = "";
        if (type === "open" && desc) {
            about = T.clean(String(desc));
            const cfg = (await snapshot("main")).cfg;
            if (T.codePoints(about) > L.descMax) throw new ChatError(400, "long", `説明は${L.descMax}文字までです。`);
            if (T.containsSecret(about, secrets) || T.piiKind(about) || T.hasUrl(about) || T.solicitsContact(about) || T.adminWordHit(about, cfg.words) || T.severeHit(about) || T.mildHit(about)) throw new ChatError(400, "bad-desc", "この説明は使えません。");
        }
        if (type === "open") {
            if ((await liveRooms(K.opens())).length >= L.openMax) throw new ChatError(429, "too-many-open", "オープンチャットがいっぱいです。いまある部屋に参加してください。");
            if ((await ex({ op: "incr", key: K.oc(me.uk), ttl: 86400 })) > L.openPerDay) throw new ChatError(429, "open-rate", `オープンチャットを作れるのは、1日${L.openPerDay}個までです。`);
        }
        const id = await newRoomId();
        const room = { id, type, name: roomName, members: [me.uk], createdBy: me.uk, createdAt: now(), ...(about ? { desc: about } : {}) };
        await saveRoom(room);
        await ex({ op: "sadd", key: K.urooms(me.uk), member: id, ttl: L.roomTtlSec });
        if (type === "group") await ex({ op: "sadd", key: K.groups(), member: id });
        if (type === "open") {
            await ex({ op: "sadd", key: K.opens(), member: id });
            return { ok: true, room: roomView(room, me.uk) };
        }
        const invite = await newInvite(id);
        return { ok: true, room: roomView(room, me.uk), invite };
    }
    async function joinRoom({ token, code }) {
        assertOpen();
        const me = need(token);
        await requireJoined(me.uk);
        const c = typeof code === "string" ? code.trim() : "";
        if (!c) throw new ChatError(400, "bad-code", "招待コードを入力してください。");
        const roomId = await ex({ op: "get", key: K.invite(c) });
        if (!roomId) throw new ChatError(404, "bad-code", "その招待コードは使えません(すでに使われたか、間違っています)。");
        return withRoom(roomId, async () => addMember(await loadRoom(roomId), me, c));
    }
    async function joinOpen({ token, room }) {
        assertOpen();
        const me = need(token);
        await requireJoined(me.uk);
        const r = await loadRoom(room);
        if (r.type !== "open") throw new ChatError(403, "not-open", "この部屋は、招待コードがないと入れません。");
        return withRoom(r.id, async () => addMember(await loadRoom(r.id), me));
    }
    // shortcut: members は読んで書き戻すので、同時に参加すると片方が漏れることがある(押し直せば入れる)。多くなったら store の集合にする
    async function addMember(room, me, c) {
        if (room.members.includes(me.uk)) return { ok: true, room: roomView(room, me.uk), already: true };
        if ((room.kicked || []).includes(me.uk)) throw new ChatError(403, "kicked", "この部屋には、参加できません。");
        const count = await ex({ op: "scard", key: K.urooms(me.uk) });
        if (count >= L.maxRoomsPerUser) throw new ChatError(429, "too-many-rooms", "作れる・入れる部屋の数が上限です。要らない部屋から抜けてください。");
        const cap = roomCap(room.type);
        if (room.members.length >= cap) throw new ChatError(409, "room-full", isPair(room.type) ? "この招待は、もう使われています。" : "このグループは満員です。");
        room.members.push(me.uk);
        await saveRoom(room);
        await ex({ op: "sadd", key: K.urooms(me.uk), member: room.id, ttl: L.roomTtlSec });
        if (c && room.members.length >= cap) await ex({ op: "del", key: K.invite(c) }); // 満員になった招待コードは、使い回せないようにする
        return { ok: true, room: roomView(room, me.uk) };
    }
    async function myRooms({ token }) {
        assertOpen();
        const me = need(token);
        const ids = await ex({ op: "smembers", key: K.urooms(me.uk) });
        const raws = await exec(ids.map((id) => ({ op: "get", key: K.room(id) })));
        const list = raws.map(parse).filter(Boolean);
        // DM は「自分」ではなく「相手」の、いまの名前で表示する(部屋そのものに名前は無い)
        const others = list.filter((r) => isPair(r.type)).map((r) => r.members.find((u) => u !== me.uk)).filter(Boolean);
        const otherRaws = await exec(others.map((uk) => ({ op: "get", key: K.u(uk) })));
        const otherName = new Map(others.map((uk, i) => [uk, parse(otherRaws[i])]));
        const views = list.map((r) => {
            const v = roomView(r, me.uk);
            if (isPair(r.type)) {
                const otherUk = r.members.find((u) => u !== me.uk);
                const other = otherUk ? otherName.get(otherUk) : null;
                v.name = other ? other.name : "(抜けました)";
            }
            return v;
        });
        const order = { dm: 0, direct: 1, group: 2, open: 3 };
        views.sort((a, b) => order[a.type] - order[b.type] || a.name.localeCompare(b.name, "ja"));
        const all = [{ id: "main", type: "main", name: rooms.main, memberCount: null, mine: false }, ...views];
        const seqs = await exec(all.map((v) => ({ op: "get", key: K.seq(v.id) })));
        all.forEach((v, i) => { if (seqs[i]) v.last = Number(seqs[i]); }); // 未読の印に使う
        const blocks = await ex({ op: "smembers", key: K.block(me.uk) });
        const names = await exec(blocks.map((uk) => ({ op: "get", key: K.u(uk) })));
        const blocked = blocks.map((uk, i) => ({ tag: tagOf(uk), name: (parse(names[i]) || {}).name || "(不明)" }));
      // 一覧に出す「最後の発言」。非表示の発言と、ブロックした相手の発言は出さない
      const recent = await exec(all.flatMap((v) => [{ op: "range", key: K.msgs(v.id), n: 100 }, { op: "smembers", key: K.hid(v.id) }]));
      all.forEach((v, i) => {
        const hid = new Set(recent[i * 2 + 1].map(String));
        const m = recent[i * 2].map(parse).find((x) => x && !hid.has(String(x.id)) && !blocks.includes(x.uk));
        const news = recent[i * 2].map(parse).filter((x) => x && x.uk !== me.uk && !hid.has(String(x.id)) && !blocks.includes(x.uk)).map((x) => [x.id, x.g]);
        if (news.length) v.news = news; // 未読の件数用
        if (m) v.preview = { t: m.t, g: m.g, n: m.n, x: String(m.x).slice(0, 60) };
      });
        const dmOff = Boolean(await ex({ op: "get", key: K.nodm(me.uk) }));
        return { ok: true, dmOff, blocked, rooms: all };
    }
    async function leaveRoom(a) {
        assertOpen();
        need(a.token);
        return withRoom(a.room, () => leaveRoomLocked(a));
    }
    async function leaveRoomLocked({ token, room }) {
        assertOpen();
        const me = need(token);
        if (!room || room === "main") throw new ChatError(400, "cant-leave", "この部屋からは抜けられません。");
        const r = await loadRoom(room);
        requireMember(r, me.uk);
        r.members = r.members.filter((uk) => uk !== me.uk);
        // DMを抜ける = その相手からは、もう届かない
        if (r.type === "direct" && r.members[0]) await ex({ op: "sadd", key: K.block(me.uk), member: r.members[0], ttl: L.blockTtlSec });
        await ex({ op: "srem", key: K.urooms(me.uk), member: r.id });
        if (!r.members.length) {
            await removeRoom(r);
        } else {
            await saveRoom(r);
        }
        return { ok: true };
    }
    async function renameRoom(a) {
        assertOpen();
        need(a.token);
        return withRoom(a.room, () => renameRoomLocked(a));
    }
    async function renameRoomLocked({ token, room, name }) {
        assertOpen();
        const me = need(token);
        const r = await loadRoom(room);
        if (r.type !== "group") throw new ChatError(400, "cant-rename", "この部屋の名前は変えられません。");
        requireMember(r, me.uk);
        const main = await snapshot("main");
        const chk = T.checkName(name, { maxChars: L.groupNameMax, extraWords: main.cfg.words });
        if (!chk.ok) throw new ChatError(400, chk.code, chk.reason);
        r.name = chk.name;
        await saveRoom(r);
        return { ok: true, room: roomView(r, me.uk) };
    }
    async function roomInvite({ token, room }) {
        assertOpen();
        const me = need(token);
        const r = await loadRoom(room);
        if (r.type === "main" || r.type === "open") throw new ChatError(400, "cant-invite", "この部屋の招待コードは作れません。");
        requireMember(r, me.uk);
        if (r.members.length >= roomCap(r.type)) throw new ChatError(409, "room-full", "これ以上は入れません。");
        return { ok: true, code: await newInvite(r.id) };
    }
    async function removeRoom(r) {
        await exec([K.room, K.msgs, K.hid, K.cfg, K.reported, K.ok, K.re].map((key) => ({ op: "del", key: key(r.id) })));
        if (!isPair(r.type)) await ex({ op: "srem", key: r.type === "open" ? K.opens() : K.groups(), member: r.id });
        invalidate(r.id);
    }
    // 一覧に残った、期限切れの部屋のIDは、ここで消す
    async function liveRooms(key) {
        const ids = await ex({ op: "smembers", key });
        const rs = (await exec(ids.map((id) => ({ op: "get", key: K.room(id) })))).map(parse);
        await exec(ids.filter((id, i) => !rs[i]).map((id) => ({ op: "srem", key, member: id })));
        return rs.filter(Boolean);
    }
    async function openRooms({ token }) {
        assertOpen();
        const me = need(token);
        await requireJoined(me.uk);
        const list = (await liveRooms(K.opens())).map((r) => ({ id: r.id, name: r.name, desc: r.desc || "", memberCount: r.members.length, joined: r.members.includes(me.uk) }));
        list.sort((a, b) => b.memberCount - a.memberCount || a.name.localeCompare(b.name, "ja"));
        return { ok: true, rooms: list };
    }
    async function adminDelete({ token, room }) {
        adminAuth(token);
        const r = await loadRoom(room);
        forbidDm(r);
        if (r.type === "main") throw new ChatError(400, "cant-delete", "全体チャットは削除できません。");
        // 各自の urooms に残るIDは、部屋の実体が無いので一覧に出ない
        await removeRoom(r);
        return { ok: true };
    }
    async function adminRooms({ token }) {
        adminAuth(token);
        const list = [...(await liveRooms(K.groups())), ...(await liveRooms(K.opens()))]
            .map((r) => ({ id: r.id, name: (r.type === "open" ? "【オープン】" : "") + r.name, memberCount: r.members.length }));
        list.sort((a, b) => a.name.localeCompare(b.name, "ja"));
        return { ok: true, rooms: [{ id: "main", name: rooms.main, memberCount: null }, ...list] };
    }

    return {
        L, closed: () => closed, rooms,
        join, poll, send, report,
        createRoom, joinRoom, joinOpen, startDm, setDm, unblock, kick, react, unsend, board, pin, pollCreate, pollVote, pollClose, adminBoardClear, openRooms, myRooms, leaveRoom, renameRoom, roomInvite,
        adminCheck, checkPlayerName, pushKey, pushSet, adminLogin, adminSession, adminAuth, adminState, adminHide, adminBan, adminUnban, adminConfig, adminClear, adminDelete, adminRooms,
        _parseToken: parseToken,
    };
}

module.exports = { createChat, ChatError, DEFAULT_LIMITS };
