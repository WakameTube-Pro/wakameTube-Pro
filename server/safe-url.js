"use strict";
// SSRF 対策: サーバーが「ユーザーが指定したURL」を取得するとき、
// 内部ネットワーク (localhost・社内IP・クラウドのメタデータ 169.254.169.254 など) へ行かせないための部品。
//
// 守り方は2段階:
//   1. 取得の前に、URL が http/https で、ホストがIPアドレスそのものなら公開IPかを確認する (assertPublicHttpUrl)
//   2. 実際の接続のとき、DNSで引いたIPが公開IPかを確認する (safeLookup)
//      → 「公開ドメインのように見えて、実は 127.0.0.1 を指す」DNS や、
//        リダイレクト先が内部IPのケースも、接続の直前で止められる。
const dns = require("dns");
const net = require("net");
const http = require("http");
const https = require("https");

// ---- IPv4 ----
function ipv4ToInt(ip) {
  return ip.split(".").reduce((n, p) => (n << 8) + Number(p), 0) >>> 0;
}

// [開始, マスクのビット数] の一覧 (公開インターネットではないもの)
const BLOCKED_V4 = [
  ["0.0.0.0", 8],        // このネットワーク
  ["10.0.0.0", 8],       // プライベート
  ["100.64.0.0", 10],    // CGNAT
  ["127.0.0.0", 8],      // ループバック
  ["169.254.0.0", 16],   // リンクローカル (クラウドのメタデータ含む)
  ["172.16.0.0", 12],    // プライベート
  ["192.0.0.0", 24],     // IETF 予約
  ["192.0.2.0", 24],     // ドキュメント用
  ["192.88.99.0", 24],   // 6to4 リレー
  ["192.168.0.0", 16],   // プライベート
  ["198.18.0.0", 15],    // ベンチマーク
  ["198.51.100.0", 24],  // ドキュメント用
  ["203.0.113.0", 24],   // ドキュメント用
  ["224.0.0.0", 4],      // マルチキャスト
  ["240.0.0.0", 4],      // 予約 (255.255.255.255 含む)
].map(([base, bits]) => ({ base: ipv4ToInt(base), mask: bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0 }));

function isBlockedV4(ip) {
  const n = ipv4ToInt(ip);
  return BLOCKED_V4.some(({ base, mask }) => ((n & mask) >>> 0) === ((base & mask) >>> 0));
}

// ---- IPv6 ----
// "::ffff:1.2.3.4" や "::" を含む表記を、8個の16bit値に展開する。失敗したら null
function expandV6(ip) {
  ip = ip.split("%")[0]; // ゾーンID (fe80::1%eth0) を除く
  let tailV4 = null;
  const lastColon = ip.lastIndexOf(":");
  if (ip.includes(".")) {
    tailV4 = ip.slice(lastColon + 1);
    if (!net.isIPv4(tailV4)) return null;
    const v = ipv4ToInt(tailV4);
    ip = ip.slice(0, lastColon + 1) + ((v >>> 16) & 0xffff).toString(16) + ":" + (v & 0xffff).toString(16);
  }
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if ((halves.length === 1 && missing !== 0) || missing < 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

function isBlockedV6(ip) {
  const g = expandV6(ip);
  if (!g) return true; // 読めないものは通さない
  const embeddedV4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  if (g.every((x) => x === 0)) return true;                                   // ::  (未指定)
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true;         // ::1 (ループバック)
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return isBlockedV4(embeddedV4(g[6], g[7])); // ::ffff:a.b.c.d (IPv4射影)
  if (g.slice(0, 6).every((x) => x === 0)) return isBlockedV4(embeddedV4(g[6], g[7]));                     // ::a.b.c.d (互換)
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return isBlockedV4(embeddedV4(g[6], g[7])); // 64:ff9b::/96 (NAT64)
  if (g[0] === 0x2002) return isBlockedV4(embeddedV4(g[1], g[2]));            // 2002::/16 (6to4)
  if ((g[0] & 0xfe00) === 0xfc00) return true;                                // fc00::/7 (ユニークローカル)
  if ((g[0] & 0xffc0) === 0xfe80) return true;                                // fe80::/10 (リンクローカル)
  if ((g[0] & 0xff00) === 0xff00) return true;                                // ff00::/8 (マルチキャスト)
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;                        // 2001:db8::/32 (ドキュメント用)
  return false;
}

// 公開インターネット上のアドレスではなければ true
function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) return isBlockedV4(ip);
  if (net.isIPv6(ip)) return isBlockedV6(ip);
  return true;
}

function makeError(message) {
  const err = new Error(message);
  err.status = 400;
  err.code = "E_BLOCKED_URL";
  return err;
}

// ホスト名 (角括弧なし) を確認する。IPアドレスそのものなら公開IPかを見る。
// ドメイン名の場合は、接続時に safeLookup が確認する。
function assertPublicHost(hostname) {
  const host = String(hostname || "").replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) throw makeError("ホスト名がありません");
  if (host === "localhost" || host.endsWith(".localhost")) throw makeError("このアドレスには接続できません");
  if (net.isIP(host) && isPrivateAddress(host)) throw makeError("このアドレスには接続できません");
}

// http / https の URL で、内部アドレスではないことを確認して URL オブジェクトを返す
function assertPublicHttpUrl(raw) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw makeError("URLの形式が正しくありません");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw makeError("http / https のURLだけ指定できます");
  assertPublicHost(url.hostname);
  return url;
}

// 接続の直前に、名前解決した結果のIPを確認する lookup 関数 (http.Agent / https.Agent に渡す)
function safeLookup(hostname, options, callback) {
  if (typeof options === "function") {
    callback = options;
    options = {};
  }
  dns.lookup(hostname, options, (err, address, family) => {
    if (err) return callback(err);
    const list = Array.isArray(address) ? address : [{ address, family }];
    if (list.length === 0 || list.some((a) => isPrivateAddress(a.address))) {
      return callback(makeError("このアドレスには接続できません"));
    }
    callback(null, address, family);
  });
}

const httpAgent = new http.Agent({ lookup: safeLookup });
const httpsAgent = new https.Agent({ lookup: safeLookup });

// axios に渡す設定。ユーザー指定のURLを取得するときは、必ずこれを展開して使う:
//   axios.get(url, { ...safeAxiosOptions(), headers: ... })
function safeAxiosOptions(extra = {}) {
  return {
    httpAgent,
    httpsAgent,
    proxy: false, // プロキシ経由だと、接続先の確認が効かなくなる
    timeout: 10000,
    maxRedirects: 5,
    maxContentLength: 5 * 1024 * 1024,
    maxBodyLength: 5 * 1024 * 1024,
    // リダイレクト先も毎回確認する
    beforeRedirect: (opts) => assertPublicHost(opts.hostname || opts.host),
    ...extra,
  };
}

module.exports = {
  isPrivateAddress,
  assertPublicHost,
  assertPublicHttpUrl,
  safeLookup,
  safeAxiosOptions,
};
