'use strict';
/* ガンワールド 3D 対戦サーバー。  npm install → npm start → http://localhost:8080 */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');
const { WebSocketServer } = require('ws');
const bots = require('./bots.js');

const MAX_PLAYERS = 10, MAX_ROOMS = 50, ROUND = 300, BREAK = 6, INVINCIBLE = 2, TICK = 1 / 15;

/* ---- ゲームの配信 ---- */

/* ---- 部屋 ---- */
const rooms = new Map();
let nextId = 1;
const send = (ws, o) => { if (ws && ws.readyState === 1 && ws.bufferedAmount < 1e6) ws.send(JSON.stringify(o)); };
const cast = (room, o, except) => { for (const p of room.players.values()) if (p !== except) send(p.ws, o); };
const num = (v, a, b) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : 0);
const cleanName = s => [...String(s || '').replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e]/g, '').trim()].slice(0, 10).join('') || 'P' + crypto.randomInt(100, 1000);
const vec = a => (Array.isArray(a) && a.length === 3 && a.every(Number.isFinite) ? a.map(v => num(v, -500, 500)) : null);

function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c;
  do { c = ''; for (let i = 0; i < 5; i++) c += A[crypto.randomInt(A.length)]; } while (rooms.has(c));
  return c;
}
function makeRoom(priv, owner, opt) {
  if (rooms.size >= MAX_ROOMS) return null;
  const room = { code: newCode(), priv, owner, players: new Map(), fight: false, t: ROUND, brk: 0, wins: [0, 0, 0],
    size: num(opt.size, 0, 5) | 0, lv: num(opt.lv, 0, bots.LEVELS.length - 1) | 0 };
  rooms.set(room.code, room);
  return room;
}
const team = (room, tm) => [...room.players.values()].filter(p => p.tm === tm);

const humans = room => [...room.players.values()].filter(p => !p.bot);

function addBot(room, tm) {
  const used = new Set(team(room, tm).filter(p => p.bot).map(p => p.no));
  let no = 1;
  while (used.has(no)) no++;
  const b = { id: nextId++, bot: true, no, tm, name: `AI-${tm === 1 ? '赤' : '青'}${no}`, room, kills: 0 };
  revive(b); bots.spawn(b);
  room.players.set(b.id, b);
  return b;
}
/* 各チームが size 人になるようにAIを増減する */
function fillBots(room) {
  for (const tm of [1, 2]) {
    const list = team(room, tm), ai = list.filter(p => p.bot);
    let n = list.length;
    while (n > room.size && ai.length) { room.players.delete(ai.pop().id); n--; }
    while (n < room.size) { addBot(room, tm); n++; }
  }
}

function revive(p) { p.hp = 100; p.out = 0; p.inv = INVINCIBLE; }
function newRound(room) {
  /* 人数が2人以上ずれていたら移して均等にする */
  for (;;) {
    const a = team(room, 1).filter(p => !p.bot), b = team(room, 2).filter(p => !p.bot);
    if (Math.abs(a.length - b.length) < 2) break;
    const [from, to] = a.length > b.length ? [a, 2] : [b, 1];
    from[from.length - 1].tm = to;
  }
  fillBots(room);
  room.t = ROUND; room.brk = 0;
  room.fight = team(room, 1).length > 0 && team(room, 2).length > 0;
  for (const p of room.players.values()) { revive(p); if (p.bot) bots.spawn(p); send(p.ws, { k: 'round', tm: p.tm }); }
}

function join(p, room) {
  if (!room) return send(p.ws, { k: 'err', msg: '部屋を作れません(サーバーが満員です)' });
  if (humans(room).length >= MAX_PLAYERS) return send(p.ws, { k: 'err', msg: 'その部屋は満員です' });
  leave(p);
  const a = team(room, 1).filter(q => !q.bot).length, b = team(room, 2).filter(q => !q.bot).length;
  Object.assign(p, { room, tm: a < b ? 1 : b < a ? 2 : crypto.randomInt(1, 3), x: 0, z: 0, y: 0, st: 0, kills: 0 });
  revive(p);
  /* 戦いが進んでいる途中(誰かがやられた後)の参加は、次のラウンドまで観戦 */
  /* AIがいるときは、生きているAIと交代する */
  const mates = team(room, p.tm).filter(q => q.bot), swap = mates.find(q => !q.out) || mates[0];
  if (swap) room.players.delete(swap.id);
  if (room.fight && (swap ? swap.out : [...room.players.values()].some(q => q.out))) { p.out = 1; p.hp = 0; }
  room.players.set(p.id, p);
  send(p.ws, { k: 'joined', id: p.id, code: room.code, priv: room.priv, tm: p.tm, out: p.out, wins: room.wins, size: room.size, lv: bots.LEVELS[room.lv].name });
  cast(room, { k: 'feed', msg: `${p.name} が参加しました` }, p);
  if (!room.fight && (room.size || (team(room, 1).length && team(room, 2).length))) newRound(room);
}
function leave(p) {
  const room = p.room;
  if (!room) return;
  room.players.delete(p.id);
  p.room = null;
  if (!humans(room).length) return void rooms.delete(room.code);
  if (room.size && team(room, p.tm).length < room.size) {   /* 抜けた分はAIが引き継ぐ */
    const b = addBot(room, p.tm);
    Object.assign(b, { x: p.x, z: p.z, out: p.out, hp: p.hp });
    if (bots.blocked(b.x, b.z, 0.35)) bots.spawn(b);
  }
  cast(room, { k: 'feed', msg: `${p.name} が退出しました` });
}

function hit(p, m) {
  const q = p.room.players.get(m.id);
  if (!q || p.hits < 1) return;
  p.hits--;
  damage(p.room, p, q, num(m.d, 0, 400));
}
function damage(room, p, q, d) {
  if (!d || !room.fight || room.brk > 0 || p.out || q.out || q.tm === p.tm || q.inv > 0) return;
  q.hp -= d;
  if (q.bot) q.ai.hurt = true, q.ai.foe = p.id;
  if (q.hp <= 0) {
    q.hp = 0; q.out = 1; p.kills++;
    cast(room, { k: 'feed', msg: `${p.name} が ${q.name} をヒット!` });
  }
  send(q.ws, { k: 'dmg', hp: q.hp, out: q.out });
}

const handlers = {
  list(p) {
    const list = [...rooms.values()].filter(r => !r.priv)
      .map(r => ({ code: r.code, owner: r.owner, n: humans(r).length, max: MAX_PLAYERS, size: r.size, lv: bots.LEVELS[r.lv].name }));
    send(p.ws, { k: 'rooms', rooms: list.slice(0, 50) });
  },
  quick(p, m) {
    p.name = cleanName(m.name);
    const open = [...rooms.values()].filter(r => !r.priv && humans(r).length < MAX_PLAYERS && r !== p.room)
      .sort((x, y) => humans(y).length - humans(x).length)[0];
    join(p, open || makeRoom(false, p.name, m));
  },
  create(p, m) { p.name = cleanName(m.name); join(p, makeRoom(!!m.priv, p.name, m)); },
  join(p, m) {
    p.name = cleanName(m.name);
    const room = rooms.get(String(m.code || '').toUpperCase().trim());
    if (!room) return send(p.ws, { k: 'err', msg: 'その合言葉の部屋はありません' });
    if (room === p.room) return;
    join(p, room);
  },
  leave(p) { leave(p); send(p.ws, { k: 'left' }); },
  s(p, m) {
    if (!p.room) return;
    const x = num(m.x, -19, 19), z = num(m.z, -60, 30);
    p.moving = Math.hypot(x - p.x, z - p.z) > 0.05;
    p.x = x; p.z = z; p.y = num(m.y, -1e4, 1e4); p.st = num(m.st, 0, 2) | 0;
  },
  shot(p, m) {
    const a = vec(m.a), d = vec(m.d);
    if (p.room && !p.out && a && d && p.shots >= 1) { p.shots--; cast(p.room, { k: 'shot', id: p.id, a, d }, p); }
  },
  hit(p, m) { if (p.room) hit(p, m); },
};

let nameCheck = async () => ({ ok: true });
const wss = new WebSocketServer({ noServer: true, maxPayload: 2048 });
wss.on('connection', ws => {
  const p = { id: nextId++, ws, room: null, name: '', msgs: 120, hits: 30, shots: 30 };
  ws.player = p; ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('close', () => leave(p));
  ws.on('message', async data => {
    if (p.msgs < 1) return;          /* 送りすぎは捨てる */
    p.msgs--;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m.k !== 'string' || !Object.hasOwn(handlers, m.k)) return;
    if (typeof m.name === 'string' && m.name.trim()) { // 名前はチャットと同じ禁止語で確認する
      const chk = await nameCheck(cleanName(m.name)).catch(() => ({ ok: false }));
      if (!chk.ok) return send(ws, { k: 'err', msg: chk.reason || 'その名前は使えません。' });
      if (ws.readyState !== 1) return;
    }
    handlers[m.k](p, m);
  });
});

/* ---- 時間の進行と、全員への状況配信 ---- */
let last = Date.now();
setInterval(() => {
  const now = Date.now(), dt = Math.min(1, (now - last) / 1000);
  last = now;
  for (const ws of wss.clients) {
    const p = ws.player;
    p.msgs = Math.min(120, p.msgs + 60 * dt);
    p.hits = Math.min(30, p.hits + 25 * dt);
    p.shots = Math.min(30, p.shots + 25 * dt);
  }
  for (const room of rooms.values()) {
    const red = team(room, 1), blue = team(room, 2), all = [...room.players.values()];
    for (const p of all) p.inv = Math.max(0, p.inv - dt);
    if (room.fight && room.brk <= 0) {
      for (const b of all) if (b.bot && !b.out) {
        bots.think(b, all, room.lv, dt, (q, d) => damage(room, b, q, d), (a, d, l) => cast(room, { k: 'shot', id: b.id, a, d, l }));
      }
      /* 人が全員やられたら、AIだけの戦いは早めに切り上げる */
      if (all.every(p => p.bot || p.out)) room.t = Math.min(room.t, 20);
    }
    if (room.brk > 0) {
      room.brk -= dt;
      if (room.brk <= 0) newRound(room);
    } else if (room.fight) {
      room.t -= dt;
      const r = red.filter(p => !p.out).length, b = blue.filter(p => !p.out).length;
      if (!red.length || !blue.length) newRound(room);   /* 相手がいなくなったら待ち状態に戻す */
      else if (!r || !b || room.t <= 0) {
        const win = r === b ? 0 : r > b ? 1 : 2;
        if (win) room.wins[win]++;
        room.brk = BREAK;
        cast(room, { k: 'end', win, red: r, blue: b, wins: room.wins });
      }
    }
    cast(room, {
      k: 'snap', t: Math.max(0, Math.round(room.t)), fight: room.fight,
      p: [...room.players.values()].map(p => [p.id, p.name, p.tm, p.x, p.z, p.y, p.st, Math.round(p.hp), p.out, p.kills, p.bot ? 1 : 0]),
    });
  }
}, TICK * 1000);

/* 切れた接続を片付ける */
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping();
  }
}, 20000);

/* サイトの HTTP サーバーに相乗りする。allowed が通した接続だけ受ける */
require('./count.js').set({
  count: () => [...rooms.values()].reduce((n, r) => n + humans(r).length, 0),
  list: () => [...rooms.values()].map((r) => ({ code: r.code, priv: r.priv, players: humans(r).map((p) => ({ id: p.id, name: p.name })) })),
  kick: (id) => {
    for (const r of rooms.values()) for (const p of humans(r)) if (p.id === id) { send(p.ws, { k: 'err', msg: '管理者により退出になりました。' }); p.ws.close(); return true; }
    return false;
  },
});

module.exports = function attach(server, allowed, checkName) {
  if (checkName) nameCheck = checkName;
  server.on('upgrade', (req, socket, head) => {
    if (req.url.split('?')[0] !== '/game/gunworld-ws' || !allowed(req)) return socket.destroy();
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });
};

