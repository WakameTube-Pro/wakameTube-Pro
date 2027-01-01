'use strict';
/* 対戦用AI。地形はゲーム本体(ガンワールド_3D.html)の障害物生成コードをそのまま実行して読み取るので、画面と一致する。 */
const fs = require('fs'), path = require('path'), vm = require('vm');

/* ---- 地形の読み取り ---- */
const solids = [], rects = [], circles = [];
{
  const html = fs.readFileSync(path.join(__dirname, '../../views/game/games/gun-world.ejs'), 'utf8');
  const a = html.indexOf('const OBB=[],OBC=[]'), b = html.indexOf('/* 敵 = ', a);
  if (a < 0 || b < 0) throw new Error('ゲームファイルから地形を読み取れません');
  const geo = type => class { constructor(...v) { this.type = type; this.v = v; } };
  class Mesh { constructor(g) { this.geometry = g; this.rotation = {}; this.position = { set: (x, y, z) => Object.assign(this.position, { x, y, z }) }; } }
  const env = [];
  const ctx = { env, scene: { add() {} }, lam: () => null, T3: { Mesh, BoxGeometry: geo('box'), CylinderGeometry: geo('cyl'), ConeGeometry: geo('cone'), SphereGeometry: geo('dome') } };
  const map = vm.runInNewContext(html.slice(a, b) + ';({OBB,OBC})', ctx);
  for (const o of map.OBB) rects.push([...o]);
  for (const o of map.OBC) circles.push([...o]);
  for (const { geometry: g, position: p } of env) {
    const v = g.v;
    if (g.type === 'box') solids.push({ box: [p.x - v[0] / 2, p.y - v[1] / 2, p.z - v[2] / 2, p.x + v[0] / 2, p.y + v[1] / 2, p.z + v[2] / 2] });
    else if (g.type === 'cyl') solids.push({ x: p.x, z: p.z, r: v[0], h: v[2], top: v[0] });
    else if (g.type === 'cone') solids.push({ x: p.x, z: p.z, r: v[0] * (v[2] === 4 ? 0.8 : 0.95), h: v[1], top: 0 });
    else solids.push({ x: p.x, z: p.z, r: v[0], dome: true });
  }
  /* 工房の壁(ゲーム本体の COL.push と同じ位置) */
  for (const r of [[-6.7, 10.8, -1.5, 11], [1.5, 10.8, 6.7, 11], [-6.7, 22, 6.7, 22.2], [6.5, 10.8, 6.7, 22.2], [-6.7, 10.8, -6.5, 22.2]]) {
    rects.push(r); solids.push({ box: [r[0], 0, r[1], r[2], 5.1, r[3]] });
  }
}

/* ---- 視線 ---- */
function blocks(s, a, d) {
  if (s.box) {
    let t0 = 0, t1 = 1;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(d[i]) < 1e-9) { if (a[i] < s.box[i] || a[i] > s.box[i + 3]) return false; continue; }
      let u = (s.box[i] - a[i]) / d[i], v = (s.box[i + 3] - a[i]) / d[i];
      if (u > v) [u, v] = [v, u];
      t0 = Math.max(t0, u); t1 = Math.min(t1, v);
      if (t0 > t1) return false;
    }
    return true;
  }
  const ox = a[0] - s.x, oz = a[2] - s.z;
  if (s.dome) {
    const L = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    const t = Math.max(0, Math.min(1, -(ox * d[0] + a[1] * d[1] + oz * d[2]) / L));
    return Math.hypot(ox + d[0] * t, a[1] + d[1] * t, oz + d[2] * t) < s.r;
  }
  const A = d[0] * d[0] + d[2] * d[2], B = 2 * (ox * d[0] + oz * d[2]), C = ox * ox + oz * oz - s.r * s.r, D = B * B - 4 * A * C;
  if (A < 1e-9 || D < 0) return false;
  const t0 = Math.max(0, (-B - Math.sqrt(D)) / (2 * A)), t1 = Math.min(1, (-B + Math.sqrt(D)) / (2 * A));
  if (t0 > t1) return false;
  for (let i = 0; i <= 6; i++) {          /* 円すいは上ほど細い */
    const t = t0 + (t1 - t0) * i / 6, y = a[1] + d[1] * t;
    if (y <= s.h && Math.hypot(ox + d[0] * t, oz + d[2] * t) <= s.r + (s.top - s.r) * y / s.h) return true;
  }
  return false;
}
const sight = (a, b) => { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; return !solids.some(s => blocks(s, a, d)); };

/* ---- 経路(0.5mの格子でA*) ---- */
const CELL = 0.5, X0 = -18.5, Z0 = -58, NX = 75, NZ = 133;
const blocked = (x, z, r) => rects.some(o => x > o[0] - r && x < o[2] + r && z > o[1] - r && z < o[3] + r) || circles.some(o => Math.hypot(x - o[0], z - o[1]) < o[2] + r);
const grid = new Uint8Array(NX * NZ);
const cx = i => X0 + (i % NX) * CELL, cz = i => Z0 + Math.floor(i / NX) * CELL;
for (let i = 0; i < grid.length; i++) grid[i] = blocked(cx(i), cz(i), 0.4) ? 1 : 0;
const cellOf = (x, z) => {
  const i = Math.max(0, Math.min(NX - 1, Math.round((x - X0) / CELL))), j = Math.max(0, Math.min(NZ - 1, Math.round((z - Z0) / CELL)));
  if (!grid[j * NX + i]) return j * NX + i;
  for (let r = 1; r < 12; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
    const u = i + di, v = j + dj;
    if (u >= 0 && u < NX && v >= 0 && v < NZ && !grid[v * NX + u]) return v * NX + u;
  }
  return -1;
};
const walk = (x0, z0, x1, z1) => {          /* まっすぐ歩けるか */
  const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.25);
  for (let i = 1; i <= n; i++) if (blocked(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n, 0.35)) return false;
  return true;
};
function route(x0, z0, x1, z1) {
  const s = cellOf(x0, z0), g = cellOf(x1, z1);
  if (s < 0 || g < 0) return [];
  const cost = new Float32Array(grid.length).fill(Infinity), from = new Int32Array(grid.length).fill(-1), heap = [];
  const push = (f, i) => { let k = heap.length; heap.push([f, i]); while (k) { const p = (k - 1) >> 1; if (heap[p][0] <= f) break; heap[k] = heap[p]; k = p; } heap[k] = [f, i]; };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      let k = 0;
      for (;;) { let c = 2 * k + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= last[0]) break; heap[k] = heap[c]; k = c; }
      heap[k] = last;
    }
    return top[1];
  };
  const gi = g % NX, gj = Math.floor(g / NX), done = new Uint8Array(grid.length);
  cost[s] = 0; push(0, s);
  while (heap.length) {
    const c = pop();
    if (c === g) break;
    if (done[c]) continue;
    done[c] = 1;
    const i = c % NX, j = Math.floor(c / NX);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const u = i + di, v = j + dj;
      if ((!di && !dj) || u < 0 || u >= NX || v < 0 || v >= NZ || grid[v * NX + u]) continue;
      if (di && dj && (grid[j * NX + u] || grid[v * NX + i])) continue;
      const n = v * NX + u, w = cost[c] + (di && dj ? 1.414 : 1);
      if (w < cost[n]) { cost[n] = w; from[n] = c; push(w + Math.hypot(u - gi, v - gj), n); }
    }
  }
  if (g !== s && from[g] < 0) return [];
  const pts = [];
  for (let c = g; c !== s; c = from[c]) pts.push([cx(c), cz(c)]);
  pts.reverse();
  /* 角を省いてなめらかにする */
  const out = [];
  let px = x0, pz = z0;
  for (let i = 0; i < pts.length;) {
    let k = i;
    while (k + 1 < pts.length && walk(px, pz, pts[k + 1][0], pts[k + 1][1])) k++;
    out.push(pts[k]); [px, pz] = pts[k]; i = k + 1;
  }
  return out;
}

/* ---- 遮蔽物のそばの地点 ---- */
const covers = [];
for (let i = 0; i < grid.length; i += 3) if (!grid[i] && cz(i) < 8 && blocked(cx(i), cz(i), 1)) covers.push([cx(i), cz(i)]);

/* ---- 考え方 ----  react=見つけてから撃つまで / acc=命中率 / gap=連射の間隔 / dmg=1発のダメージ */
const LEVELS = [
  { name: 'ふつう', react: 0.7, acc: 0.38, gap: 1.2, dmg: 17, speed: 3.0, cover: 0.35 },
  { name: 'つよい', react: 0.4, acc: 0.6, gap: 0.75, dmg: 20, speed: 3.6, cover: 0.8 },
  { name: '鬼', react: 0.22, acc: 0.8, gap: 0.45, dmg: 24, speed: 4.3, cover: 1 },
];
const rand = (a, b) => a + Math.random() * (b - a);
const eye = p => [p.x, [1.6, 1.1, 0.45][p.st] || 1.6, p.z];
const chest = p => [p.x, [1.05, 0.75, 0.3][p.st] || 1.05, p.z];
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function spawn(b) {
  let x = 0, z = 0;
  for (let k = 0; k < 40; k++) {
    x = b.tm === 1 ? rand(-14, 14) : rand(-6, 6); z = b.tm === 1 ? rand(-52, -44) : rand(-1, 3);
    if (!blocked(x, z, 0.9)) break;
  }
  Object.assign(b, { x, z, y: b.tm === 1 ? 0 : Math.PI, st: 0, ai: { path: [], think: 0, seen: 0, burst: 0, cd: rand(0.5, 1.5), hide: 0, flank: rand(-9, 9), foe: null, hurt: false } });
}

function coverFrom(b, foe, reach) {
  let best = null, bs = Infinity;
  for (const [x, z] of covers) {
    const d = Math.hypot(x - b.x, z - b.z);
    if (d > reach || d >= bs) continue;
    if (!sight(eye(foe), [x, 1.1, z])) { best = [x, z]; bs = d; }
  }
  return best;
}
/* 敵を撃てて、近くに身を隠せる地点を選ぶ(自分の側面から回り込む) */
function attackPoint(b, foe) {
  let best = null, bs = Infinity;
  const cur = dist(b, foe), want = Math.max(8, Math.min(cur - 6, 24));
  for (let k = 0; k < 45 && covers.length; k++) {
    const [x, z] = covers[Math.random() * covers.length | 0];
    const df = Math.hypot(x - foe.x, z - foe.z), dm = Math.hypot(x - b.x, z - b.z);
    let s = Math.abs(df - want) + dm * 0.35 + Math.abs(x - foe.x - b.ai.flank) * 0.25;
    if (s >= bs) continue;
    if (!sight([x, 1.6, z], chest(foe))) s += 8;
    if (s < bs) { bs = s; best = [x, z]; }
  }
  return best || [foe.x, foe.z];
}
const go = (b, to) => { b.ai.path = route(b.x, b.z, to[0], to[1]); };

/* 1体ぶんの行動。damage(相手, 量) と shot(始点, 向き, 長さ) は呼び出し側が用意する */
function think(b, everyone, level, dt, damage, shot) {
  const L = LEVELS[level], ai = b.ai;
  const foes = everyone.filter(q => q.tm !== b.tm && !q.out);
  if (!foes.length) { b.st = 0; return; }
  /* 見えている敵のうち、近くて弱っている相手を狙う */
  let foe = null, best = Infinity;
  for (const q of foes) {
    const d = dist(b, q);
    if (d > 55) continue;
    const s = d + q.hp * 0.1 - (ai.foe === q.id ? 6 : 0);
    if (s < best && (sight([b.x, 1.5, b.z], chest(q)) || sight([b.x, 1.5, b.z], eye(q)))) { foe = q; best = s; }
  }
  ai.think -= dt; ai.cd -= dt; ai.hide -= dt;
  if (foe) { if (ai.foe !== foe.id) { ai.foe = foe.id; ai.seen = 0; } ai.seen += dt; } else ai.seen = Math.max(0, ai.seen - dt);

  /* 撃たれたら、強いほど素早く物陰へ */
  if (ai.hurt) {
    ai.hurt = false;
    const from = foe || foes.find(q => q.id === ai.foe);
    if (from && ai.hide <= 0 && Math.random() < L.cover) {
      const c = coverFrom(b, from, 9);
      if (c) { go(b, c); ai.hide = rand(1.2, 2.2); ai.think = ai.hide; ai.burst = 0; }
    }
  }
  /* 次の行き先 */
  if (ai.think <= 0) {
    const target = foe || foes.reduce((a, q) => (dist(b, q) < dist(b, a) ? q : a));
    ai.think = rand(1.5, 3);
    if (foe && dist(b, foe) < 30) {                      /* 撃ち合い: 小さく横に動く */
      const dx = foe.x - b.x, dz = foe.z - b.z, n = Math.hypot(dx, dz) || 1, k = (Math.random() < 0.5 ? -1 : 1) * rand(1, 3);
      const to = [b.x - dz / n * k, b.z + dx / n * k];
      ai.path = walk(b.x, b.z, to[0], to[1]) ? [to] : [];
      ai.think = rand(0.5, 1.2);
    } else go(b, attackPoint(b, target));
  }
  /* 移動 */
  let moving = false;
  const aiming = foe && ai.seen > L.react && ai.hide <= 0;
  let step = L.speed * (aiming ? 0.45 : 1) * dt;
  while (ai.path.length && step > 0) {
    const [tx, tz] = ai.path[0], d = Math.hypot(tx - b.x, tz - b.z);
    if (d <= step) { b.x = tx; b.z = tz; step -= d; ai.path.shift(); }
    else { b.x += (tx - b.x) / d * step; b.z += (tz - b.z) / d * step; b.y = Math.atan2(tx - b.x, tz - b.z); step = 0; }
    moving = true;
  }
  b.st = !moving && ai.hide > 0 ? 1 : 0;                 /* 物陰で止まったらしゃがむ */
  if (foe) b.y = Math.atan2(foe.x - b.x, foe.z - b.z);

  /* 射撃(3点射) */
  if (!foe || ai.seen <= L.react || ai.cd > 0) return;
  if (!ai.burst) ai.burst = 3;
  ai.burst--;
  ai.cd = ai.burst ? 0.11 : L.gap * rand(0.8, 1.4);
  const d = dist(b, foe), from = [b.x + Math.sin(b.y) * 0.9, b.st ? 0.9 : 1.3, b.z + Math.cos(b.y) * 0.9];
  const aim = sight(from, chest(foe)) ? chest(foe) : eye(foe);
  if (!sight(from, aim)) return;
  const chance = L.acc * Math.max(0.25, Math.min(1, 1.15 - d / 55)) * [1, 0.75, 0.55][foe.st || 0] * (foe.moving ? 0.75 : 1) * (moving ? 0.8 : 1);
  const ok = Math.random() < chance;
  const end = ok ? aim : [aim[0] + rand(-1.2, 1.2), aim[1] + rand(-0.6, 0.9), aim[2] + rand(-1.2, 1.2)];
  const dir = [end[0] - from[0], end[1] - from[1], end[2] - from[2]], len = Math.hypot(...dir) || 1;
  shot(from, dir.map(v => v / len), ok ? len : len + 4);
  if (ok) damage(foe, L.dmg);
}

module.exports = { LEVELS, spawn, think, sight, route, blocked };
