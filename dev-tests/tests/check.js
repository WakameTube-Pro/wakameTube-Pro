const assert = require("assert");
const http = require("http");
const SRC = process.argv[2];
const { isPrivateAddress, assertPublicHttpUrl, assertPublicHost, safeLookup } = require(SRC + "/server/safe-url.js");
const { isSafeId, isVideoId } = require(SRC + "/server/safe-id.js");

let n = 0;
const ok = (cond, msg) => { n++; assert.ok(cond, msg); };

// --- アドレス判定 ---
const blocked = ["127.0.0.1","10.1.2.3","172.16.0.1","172.31.255.255","192.168.0.1","169.254.169.254","100.64.0.1","0.0.0.0","224.0.0.1","255.255.255.255","198.18.0.1",
  "::1","::","fe80::1","fc00::1","fd12:3456::1","::ffff:127.0.0.1","::ffff:7f00:1","::ffff:169.254.169.254","64:ff9b::7f00:1","2002:7f00:1::1","ff02::1","2001:db8::1"];
const allowed = ["8.8.8.8","1.1.1.1","172.15.0.1","172.32.0.1","192.169.0.1","100.63.255.255","93.184.216.34","2606:4700:4700::1111","2001:4860:4860::8888","::ffff:8.8.8.8"];
for (const ip of blocked) ok(isPrivateAddress(ip) === true, "should block " + ip);
for (const ip of allowed) ok(isPrivateAddress(ip) === false, "should allow " + ip);

// --- URL判定 ---
const badUrls = ["http://127.0.0.1/","http://localhost:3000/","http://a.localhost/","http://[::1]/","http://2130706433/","http://0x7f.1/","http://0177.0.0.1/",
  "http://169.254.169.254/latest/meta-data/","http://[::ffff:127.0.0.1]/","file:///etc/passwd","ftp://example.com/","javascript:alert(1)","not a url","http://10.0.0.1:8080/x"];
for (const u of badUrls) assert.throws(() => assertPublicHttpUrl(u), (e) => e.status === 400, "should reject " + u), n++;
for (const u of ["https://example.com/","http://example.com:8080/a?b=c","https://8.8.8.8/","https://[2606:4700:4700::1111]/"]) { assertPublicHttpUrl(u); n++; }
assert.throws(() => assertPublicHost("::1")); n++;

// --- ID判定 ---
for (const id of ["stickman","ai-company","b_football","2048","home"]) ok(isSafeId(id), id);
for (const id of ["../../etc/passwd","..","a/b","a.b","", "a b", "x".repeat(65), undefined, ["a"]]) ok(!isSafeId(id), String(id));
ok(isVideoId("dQw4w9WgXcQ")); ok(!isVideoId("short")); ok(!isVideoId("dQw4w9WgXcQ/../")); ok(!isVideoId(["dQw4w9WgXcQ"]));

// --- 接続時の確認: ローカルサーバーを立てて、localhost 経由の接続が止まること ---
const server = http.createServer((req, res) => res.end("SECRET")).listen(0, "127.0.0.1", async () => {
  const port = server.address().port;
  const agent = new http.Agent({ lookup: safeLookup });
  const result = await new Promise((resolve) => {
    http.get({ host: "localhost", port, agent }, (res) => { let b = ""; res.on("data", d => b += d); res.on("end", () => resolve("REACHED:" + b)); })
      .on("error", (e) => resolve("BLOCKED:" + e.code));
  });
  assert.strictEqual(result, "BLOCKED:E_BLOCKED_URL"); n++;
  // 対照: 確認なしのエージェントなら届く (テストが正しく「届く状況」を作れている証拠)
  const control = await new Promise((resolve) => {
    http.get({ host: "localhost", port }, (res) => { let b = ""; res.on("data", d => b += d); res.on("end", () => resolve(b)); }).on("error", (e) => resolve("ERR:" + e.code));
  });
  assert.strictEqual(control, "SECRET"); n++;
  server.close();
  console.log(`OK: ${n} checks passed`);
});
