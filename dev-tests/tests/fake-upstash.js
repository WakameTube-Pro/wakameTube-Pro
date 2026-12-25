// Upstash Redis の REST API(/pipeline)を、チャットが使うコマンドだけ再現するテスト用サーバー。
// 本物の Upstash ではなく、Redis の挙動を私(作者)が理解した範囲で実装したもの。アダプターの「コマンドの組み立て」と
// 「結果の取り出し」「障害時の振る舞い」を確かめるために使う。
const http = require("http");

function createFakeUpstash({ token = "test-token", now = Date.now } = {}) {
  const db = new Map(); // key -> { v, exp }
  const stats = { requests: 0, commands: 0, unauthorized: 0 };
  let failNext = 0, failStatus = 500, delayMs = 0;
  const live = (k) => { const e = db.get(k); if (!e) return null; if (e.exp && e.exp <= now()) { db.delete(k); return null; } return e; };
  const wrongtype = () => { throw new Error("WRONGTYPE Operation against a key holding the wrong kind of value"); };
  const str = (k) => { const e = live(k); if (e && typeof e.v !== "string") wrongtype(); return e; };
  const lst = (k) => { const e = live(k); if (e && !Array.isArray(e.v)) wrongtype(); return e; };
  const set = (k) => { const e = live(k); if (e && !(e.v instanceof Set)) wrongtype(); return e; };
  const int = (x) => { const n = Number(x); if (!Number.isInteger(n)) throw new Error("ERR value is not an integer or out of range"); return n; };

  const cmd = {
    GET: ([k]) => { const e = str(k); return e ? e.v : null; },
    SET: ([k, v, opt, ex]) => { db.delete(k); const e = { v: String(v), exp: 0 }; if (String(opt).toUpperCase() === "EX") e.exp = now() + int(ex) * 1000; db.set(k, e); return "OK"; },
    DEL: (ks) => { let n = 0; for (const k of ks) if (live(k)) { db.delete(k); n++; } return n; },
    INCRBY: ([k, by]) => { let e = str(k); if (!e) { e = { v: "0", exp: 0 }; db.set(k, e); } e.v = String(int(e.v) + int(by)); return int(e.v); },
    EXPIRE: ([k, sec, flag]) => { const e = live(k); if (!e) return 0; if (String(flag || "").toUpperCase() === "NX" && e.exp) return 0; e.exp = now() + int(sec) * 1000; return 1; },
    LPUSH: ([k, ...vs]) => { let e = lst(k); if (!e) { e = { v: [], exp: 0 }; db.set(k, e); } for (const v of vs) e.v.unshift(String(v)); return e.v.length; },
    LTRIM: ([k, a, b]) => { const e = lst(k); if (!e) return "OK"; const n = e.v.length; let s = int(a), t = int(b); if (s < 0) s += n; if (t < 0) t += n; e.v = e.v.slice(Math.max(0, s), t + 1); if (!e.v.length) db.delete(k); return "OK"; },
    LRANGE: ([k, a, b]) => { const e = lst(k); if (!e) return []; const n = e.v.length; let s = int(a), t = int(b); if (s < 0) s += n; if (t < 0) t += n; return e.v.slice(Math.max(0, s), t + 1); },
    SADD: ([k, ...ms]) => { let e = set(k); if (!e) { e = { v: new Set(), exp: 0 }; db.set(k, e); } let n = 0; for (const m of ms) if (!e.v.has(String(m))) { e.v.add(String(m)); n++; } return n; },
    SCARD: ([k]) => { const e = set(k); return e ? e.v.size : 0; },
    SMEMBERS: ([k]) => { const e = set(k); return e ? [...e.v] : []; },
    SREM: ([k, ...ms]) => { const e = set(k); if (!e) return 0; let n = 0; for (const m of ms) if (e.v.delete(String(m))) n++; if (!e.v.size) db.delete(k); return n; },
    SISMEMBER: ([k, m]) => { const e = set(k); return e && e.v.has(String(m)) ? 1 : 0; },
    TTL: ([k]) => { const e = live(k); if (!e) return -2; if (!e.exp) return -1; return Math.max(0, Math.round((e.exp - now()) / 1000)); },
  };
  const run = (c) => {
    const [name, ...args] = c.map((x) => (typeof x === "number" ? String(x) : x));
    const f = cmd[String(name).toUpperCase()];
    stats.commands++;
    if (!f) return { error: "ERR unknown command '" + name + "'" };
    try { return { result: f(args) }; } catch (e) { return { error: e.message }; }
  };

  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      stats.requests++;
      const send = (status, obj) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      if (failNext > 0) { failNext--; return send(failStatus, { error: "injected failure" }); }
      if (req.headers.authorization !== "Bearer " + token) { stats.unauthorized++; return send(401, { error: "Unauthorized" }); }
      let json; try { json = JSON.parse(body); } catch { return send(400, { error: "bad json" }); }
      if (req.url === "/pipeline") return send(200, json.map(run));
      const r = run(json);
      return send(r.error ? 400 : 200, r);
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({
    url: "http://127.0.0.1:" + server.address().port, token, stats, db,
    failNext(n = 1, status = 500) { failNext = n; failStatus = status; },
    setDelay(ms) { delayMs = ms; },
    close: () => new Promise((r) => server.close(r)),
  })));
}
module.exports = { createFakeUpstash };
