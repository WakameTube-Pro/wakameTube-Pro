const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "..");
const ID = "dQw4w9WgXcQ", REL1 = "AAAAAAAAAAA", REL2 = "BBBBBBBBBBB";
const hits = [];
const page_html = (id, srcs) => `<!doctype html><html><head><meta charset=utf-8><title>mock</title></head><body>
<script>
function showMessage(h){const d=document.createElement('div');d.className='toast';d.innerHTML=h;document.body.appendChild(d);}
function showerrorMessage(h){const d=document.createElement('div');d.className='toast err';d.innerHTML=h;document.body.appendChild(d);}
</script>
<div class="video-container"><div class="video-frame">
<video id="video" controls preload="auto" playsinline width="320"><source id="videoSrc" src="${srcs[0]}" type="video/webm"></video>
<audio id="audio"></audio>
<button id="erroreloadButton" class="hidden">reload</button></div></div>
<select id="qualitySelect">${srcs.map((s, i) => `<option value="${s}" data-container="${i == srcs.length - 1 ? "統合" : "mp4"}" data-name="q${i}"${i == srcs.length - 1 ? ' data-is-auto="true"' : ""}${i == 0 ? " selected" : ""}>q${i}</option>`).join("")}</select>
<div id="sidebarRelated"><a href="/wkt/watch/${id}"><p>self</p></a><a href="/wkt/watch/${REL1}"><p>Rel One</p></a><a href="/wkt/watch/${REL2}"><p>Rel Two</p></a></div>
<script id="wktWatchConfig" type="application/json">${JSON.stringify({ videoId: id })}</script>
<script>
document.getElementById('qualitySelect').addEventListener('change', e=>{const v=document.getElementById('video');document.getElementById('videoSrc').src=e.target.value;v.load();});
</script>
<script src="/js/wkt-player.js"></script></body></html>`;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  hits.push(u.pathname + u.search);
  if (u.pathname === "/js/wkt-player.js") return res.end(fs.readFileSync(path.join(ROOT, "src/public/js/wkt-player.js")));
  if (u.pathname === "/v/good.webm") {
    const buf = fs.readFileSync(path.join(__dirname, "fx/good.webm"));
    const r = req.headers.range;
    if (r) { const m = /bytes=(\d+)-(\d*)/.exec(r); const s = +m[1], e = m[2] ? +m[2] : buf.length - 1; res.writeHead(206, { "Content-Type": "video/webm", "Content-Range": `bytes ${s}-${e}/${buf.length}`, "Accept-Ranges": "bytes", "Content-Length": e - s + 1 }); return res.end(buf.slice(s, e + 1)); }
    res.writeHead(200, { "Content-Type": "video/webm", "Accept-Ranges": "bytes", "Content-Length": buf.length }); return res.end(buf);
  }
  if (u.pathname.startsWith("/v/bad")) { res.writeHead(404); return res.end("no"); }
  if (u.pathname === "/wkt/back/captions/ERRERRERR11") { res.writeHead(502); return res.end("{}"); }
  if (u.pathname === "/wkt/back/captions/EMPTYEMPTY1") return res.end("[]");
  if (u.pathname === "/wkt/back/captions/VTTFAILVTT1") return res.end(JSON.stringify([{ index: 0, lang: "en", name: "English", auto: false, translatable: false }]));
  if (u.pathname === "/wkt/back/captions/VTTFAILVTT1/0") { res.writeHead(502); return res.end("x"); }
  if (u.pathname === `/wkt/back/captions/${ID}`) return res.end(JSON.stringify([{ index: 0, lang: "en", name: "English", auto: false, translatable: true }]));
  if (u.pathname === `/wkt/back/captions/${ID}/0`) { res.setHeader("Content-Type", "text/vtt"); return res.end("WEBVTT\n\n00:00:00.000 --> 00:00:30.000\nhello\n"); }
  const m = /^\/wkt\/watch\/([A-Za-z0-9_-]{11})$/.exec(u.pathname);
  if (m) {
    const kind = u.searchParams.get("mock") || "good";
    const srcs = kind === "good" ? ["/v/good.webm"] : kind === "fallback" ? ["/v/bad1", "/v/bad2", "/v/good.webm"] : ["/v/bad1", "/v/bad2"];
    res.setHeader("Content-Type", "text/html; charset=utf-8"); return res.end(page_html(m[1], srcs));
  }
  if (u.pathname.startsWith("/wkt/yt/edu/")) return res.end("edu page");
  res.writeHead(404); res.end("nf");
});
let n = 0; const ok = (name) => { n++; console.log("  ✓", name); };
(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = "http://localhost:" + server.address().port;
  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const newPage = async (setup) => { const ctx = await browser.newContext(); const p = await ctx.newPage(); p.on("pageerror", (e) => { throw e; }); if (setup) await p.addInitScript(setup); return p; };
  const waitMeta = (p) => p.waitForFunction(() => document.getElementById("video").readyState >= 1, null, { timeout: 8000 });

  // 1. 続きから再生
  let p = await newPage(`if(!localStorage.getItem('seeded')){localStorage.setItem('seeded','1');localStorage.setItem('wktProgress',JSON.stringify({${ID}:{t:20,d:60,u:1}}));}`);
  await p.goto(`${base}/wkt/watch/${ID}`); await waitMeta(p);
  await p.waitForFunction(() => Math.abs(document.getElementById("video").currentTime - 20) < 1, null, { timeout: 5000 });
  assert.ok(await p.locator(".toast", { hasText: "前回の続き" }).count()); ok("resume seeks to saved position + toast");
  await p.click("[data-wkt-restart]"); assert.ok(await p.evaluate(() => document.getElementById("video").currentTime) < 1); ok("「最初から」 restarts");
  // 2. ?t= 優先
  await p.goto(`${base}/wkt/watch/${ID}?t=40`); await waitMeta(p);
  await p.waitForFunction(() => Math.abs(document.getElementById("video").currentTime - 40) < 1, null, { timeout: 5000 }); ok("?t= overrides saved position");
  // 3. 進捗の保存
  p = await newPage();
  await p.goto(`${base}/wkt/watch/${ID}`); await waitMeta(p);
  await p.evaluate(() => { const v = document.getElementById("video"); v.currentTime = 25; });
  await p.evaluate(() => document.getElementById("video").play()); await p.waitForTimeout(800);
  await p.evaluate(() => document.getElementById("video").pause()); await p.waitForTimeout(200);
  const prog = await p.evaluate(() => JSON.parse(localStorage.getItem("wktProgress") || "{}"));
  assert.ok(prog[ID] && prog[ID].t >= 24 && prog[ID].d >= 59, JSON.stringify(prog)); ok("progress saved on pause");
  await p.evaluate(() => { const v = document.getElementById("video"); v.currentTime = v.duration - 3; });
  await p.evaluate(() => document.getElementById("video").play()); await p.waitForTimeout(500); await p.evaluate(() => document.getElementById("video").pause()); await p.waitForTimeout(200);
  assert.ok(!(ID in (await p.evaluate(() => JSON.parse(localStorage.getItem("wktProgress") || "{}"))))); ok("progress cleared near the end");

  // 4. ツールバー・ショートカット
  p = await newPage();
  await p.goto(`${base}/wkt/watch/${ID}`); await waitMeta(p);
  assert.equal(await p.locator(".video-frame + .wkt-px").count(), 1); ok("toolbar placed after .video-frame");
  await p.evaluate(() => { document.getElementById("video").currentTime = 10; });
  await p.keyboard.press("l"); assert.ok(Math.abs(await p.evaluate(() => document.getElementById("video").currentTime) - 20) < 1); ok("L seeks +10s");
  await p.keyboard.press("j"); assert.ok(Math.abs(await p.evaluate(() => document.getElementById("video").currentTime) - 10) < 1); ok("J seeks -10s");
  await p.keyboard.press("5"); assert.ok(Math.abs(await p.evaluate(() => document.getElementById("video").currentTime) - 30) < 1.5); ok("5 seeks to 50%");
  await p.keyboard.press(">");
  assert.equal(await p.evaluate(() => document.getElementById("video").playbackRate), 1.25); ok("> raises speed");
  await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => localStorage.getItem("wktRate")), "1.25"); ok("speed remembered");
  await p.keyboard.press("m"); assert.equal(await p.evaluate(() => document.getElementById("video").muted), true); ok("M mutes");
  await p.keyboard.press("k"); await p.waitForTimeout(300); assert.equal(await p.evaluate(() => document.getElementById("video").paused), false); ok("K plays");
  await p.keyboard.press("k");
  // 速度の記憶が次のページで効く
  await p.goto(`${base}/wkt/watch/${ID}`); await waitMeta(p);
  assert.equal(await p.evaluate(() => document.getElementById("video").playbackRate), 1.25); ok("speed restored on next page");
  assert.equal(await p.evaluate(() => document.getElementById("video").muted), true); ok("mute restored on next page");
  // 入力中はショートカット無効
  await p.evaluate(() => { const i = document.createElement("input"); i.id = "tx"; document.body.append(i); i.focus(); document.getElementById("video").currentTime = 10; });
  await p.keyboard.press("l"); assert.ok(Math.abs(await p.evaluate(() => document.getElementById("video").currentTime) - 10) < 1); ok("shortcuts ignored while typing");
  await p.evaluate(() => document.activeElement.blur());
  // A-B
  await p.evaluate(() => { document.getElementById("video").currentTime = 5; });
  await p.keyboard.press("a");
  await p.evaluate(() => { document.getElementById("video").currentTime = 8; });
  await p.keyboard.press("a");
  await p.evaluate(() => { document.getElementById("video").playbackRate = 1; document.getElementById("video").play(); });
  await p.waitForTimeout(4500);
  const t = await p.evaluate(() => document.getElementById("video").currentTime);
  assert.ok(t >= 4.5 && t <= 8.6, "A-B loop t=" + t); ok("A-B loop keeps playback within 5–8s (t=" + t.toFixed(1) + ")");
  await p.keyboard.press("a"); await p.evaluate(() => document.getElementById("video").pause());
  // 字幕
  await p.keyboard.press("c"); await p.waitForSelector(".wkt-px-menu:not([hidden]) button");
  assert.ok((await p.locator(".wkt-px-menu button").count()) >= 3); ok("caption menu lists tracks + translate option");
  await p.getByRole("menuitem", { name: "English", exact: true }).click();
  await p.waitForSelector("video track[data-wkt]", { state: "attached" });
  assert.equal(await p.evaluate(() => document.getElementById("video").textTracks[0].mode), "showing"); ok("caption track attached and showing");

  // 4b. 字幕ボタン: 使える動画だけに出る
  const capVisible = async (id) => { const q = await newPage(); await q.goto(`${base}/wkt/watch/${id}`); await waitMeta(q); await q.evaluate(() => document.getElementById("video").play()); await q.waitForTimeout(2600); return { q, vis: await q.locator('.wkt-px button:has-text("字幕")').isVisible() }; };
  assert.equal((await capVisible(ID)).vis, true); ok("caption button shown when tracks are available");
  assert.equal((await capVisible("ERRERRERR11")).vis, false); ok("caption button hidden when the list request fails");
  assert.equal((await capVisible("EMPTYEMPTY1")).vis, false); ok("caption button hidden when the video has no captions");
  { const { q, vis } = await capVisible("EMPTYEMPTY1"); await q.keyboard.press("c"); await q.waitForSelector(".toast");
    const txt = await q.locator(".toast").last().textContent(); assert.ok(txt.includes("Edu再生")); assert.equal(await q.locator('.toast a[href="/wkt/yt/edu/EMPTYEMPTY1"]').count(), 1); ok("C key on unavailable captions → explains + offers Edu playback"); }
  { const { q, vis } = await capVisible("VTTFAILVTT1"); assert.equal(vis, true);
    await q.locator('.wkt-px button:has-text("字幕")').click(); await q.getByRole("menuitem", { name: "English", exact: true }).click();
    await q.waitForSelector(".toast.err"); assert.ok((await q.locator(".toast.err").textContent()).includes("Edu再生"));
    assert.equal(await q.locator('.wkt-px button:has-text("字幕")').isVisible(), false); ok("caption body fails → button removed + alternative offered"); }
  // 5. 連続再生 (関連動画)
  p = await newPage();
  await p.goto(`${base}/wkt/watch/${ID}`); await waitMeta(p);
  await p.evaluate(() => document.getElementById("video").dispatchEvent(new Event("ended")));
  await p.waitForSelector(".wkt-px-banner:not([hidden])");
  assert.ok((await p.locator(".wkt-px-banner span").textContent()).includes("Rel One")); ok("auto-next banner names first related video (skips self)");
  await p.click(".wkt-px-banner button.sub"); await p.waitForTimeout(300);
  assert.equal(await p.locator(".wkt-px-banner").isHidden(), true); ok("cancel hides banner");
  await p.waitForTimeout(5500); assert.ok(p.url().includes(ID) && !p.url().includes(REL1)); ok("cancelled countdown does not navigate");
  await p.evaluate(() => document.getElementById("video").dispatchEvent(new Event("ended")));
  await p.waitForURL(new RegExp(`/wkt/watch/${REL1}\\?autoplay=1`), { timeout: 8000 }); ok("countdown navigates to next with autoplay=1");
  await p.waitForFunction(() => !document.getElementById("video").paused, null, { timeout: 8000 }); ok("autoplay starts on the next page");
  // 連続再生OFF
  p = await newPage();
  await p.goto(`${base}/wkt/watch/${ID}`); await waitMeta(p);
  await p.uncheck("#wktAutoNextToggle");
  await p.evaluate(() => document.getElementById("video").dispatchEvent(new Event("ended")));
  await p.waitForTimeout(500); assert.equal(await p.locator(".wkt-px-banner").isHidden(), true); ok("auto-next OFF is respected");
  // 6. 再生リスト
  p = await newPage(`localStorage.setItem('wktQueue',JSON.stringify({id:'PLtest123',ids:['ZZZZZZZZZZZ','${ID}','YYYYYYYYYYY'],ts:1}))`);
  await p.goto(`${base}/wkt/watch/${ID}?list=PLtest123`); await waitMeta(p);
  assert.ok((await p.locator(".wkt-px-pos").textContent()).includes("2/3")); ok("playlist position shown");
  await p.evaluate(() => document.getElementById("video").dispatchEvent(new Event("ended")));
  await p.waitForURL(/\/wkt\/watch\/YYYYYYYYYYY\?autoplay=1&list=PLtest123/, { timeout: 8000 }); ok("playlist order wins over related; list kept in URL");
  await p.goto(`${base}/wkt/watch/${ID}?list=PLtest123`); await waitMeta(p);
  await p.keyboard.press("Shift+P"); await p.waitForURL(/\/wkt\/watch\/ZZZZZZZZZZZ\?autoplay=1&list=PLtest123/, { timeout: 5000 }); ok("Shift+P goes to previous in playlist");
  // 他の list の queue は使わない
  await p.goto(`${base}/wkt/watch/${ID}?list=OTHERlist`); await waitMeta(p);
  assert.equal((await p.locator(".wkt-px-pos").textContent()), ""); ok("queue for a different list ignored");

  // 7. 失敗時の自動切替: 画質
  p = await newPage();
  await p.goto(`${base}/wkt/watch/${ID}?mock=fallback`);
  await p.waitForFunction(() => { const v = document.getElementById("video"); return v.readyState >= 2 && document.getElementById("videoSrc").src.endsWith("/v/good.webm"); }, null, { timeout: 15000 });
  assert.equal(await p.evaluate(() => document.getElementById("qualitySelect").selectedIndex), 2); ok("failed source → switches quality (auto stream preferred) and plays");
  // 8. 全画質失敗 → サーバー切替
  p = await newPage();
  await p.goto(`${base}/wkt/watch/${ID}?mock=bad`);
  await p.waitForURL(/\/wkt\/watch\/dQw4w9WgXcQ\?server=acethinker/, { timeout: 15000 }); ok("all qualities fail → next server (acethinker)");
  const st = await p.evaluate((id) => JSON.parse(sessionStorage.getItem("wktFallback:" + id)), ID);
  assert.deepEqual(st.servers, ["invidious"]); ok("tried servers remembered in sessionStorage");
  // 8b. 設定画面で決めた優先順位 (Cookie wktServers) の順に切り替える
  p = await newPage("document.cookie='wktServers=siawaseok.freemake; path=/'");
  await p.goto(`${base}/wkt/watch/${ID}?mock=bad`);
  await p.waitForURL(/\/wkt\/watch\/dQw4w9WgXcQ\?server=freemake/, { timeout: 15000 }); ok("custom priority: no ?server= → current is the first (siawaseok) → next is freemake");
  const st2 = await p.evaluate((id) => JSON.parse(sessionStorage.getItem("wktFallback:" + id)), ID);
  assert.deepEqual(st2.servers, ["siawaseok"]); ok("custom priority: tried servers remembered");
  p = await newPage("document.cookie='wktServers=siawaseok.freemake; path=/'");
  await p.goto(`${base}/wkt/watch/${ID}?mock=bad&server=freemake`);
  await p.waitForURL(/\/wkt\/watch\/dQw4w9WgXcQ\?server=siawaseok/, { timeout: 15000 }); ok("custom priority: from freemake → siawaseok (first untried in priority order)");
  p = await newPage("document.cookie='wktServers=evil.rapidapi; path=/'");
  await p.goto(`${base}/wkt/watch/${ID}?mock=bad`);
  await p.waitForURL(/\/wkt\/watch\/dQw4w9WgXcQ\?server=invidious/, { timeout: 15000 }); ok("custom priority: broken names ignored, rest in default order");
  // 9. サーバーを使い切る → edu
  p = await newPage(`sessionStorage.setItem('wktFallback:${ID}',JSON.stringify({at:Date.now(),servers:['invidious','acethinker','freemake','siawaseok','rapidapi'],edu:false}))`);
  await p.goto(`${base}/wkt/watch/${ID}?mock=bad&server=rapidapi`);
  await p.waitForURL(/min-tube2-api/, { timeout: 15000 }); ok("server chain ends at last server");
  p = await newPage(`sessionStorage.setItem('wktFallback:${ID}',JSON.stringify({at:Date.now(),servers:['invidious','acethinker','freemake','siawaseok','rapidapi','min-tube2-api'],edu:false}))`);
  await p.goto(`${base}/wkt/watch/${ID}?mock=bad&server=min-tube2-api`);
  await p.waitForURL(new RegExp(`/wkt/yt/edu/${ID}`), { timeout: 15000 }); ok("all servers exhausted → Edu playback");
  // 10. Edu も失敗済み → あきらめる(ループしない)
  p = await newPage(`sessionStorage.setItem('wktFallback:${ID}',JSON.stringify({at:Date.now(),servers:['invidious','acethinker','freemake','siawaseok','rapidapi','min-tube2-api'],edu:true}))`);
  await p.goto(`${base}/wkt/watch/${ID}?mock=bad&server=min-tube2-api`);
  await p.waitForSelector(".toast.err", { timeout: 15000 });
  assert.ok((await p.locator(".toast.err").first().textContent()).includes("すべての方法")); await p.waitForTimeout(2000);
  assert.ok(p.url().includes("server=min-tube2-api")); ok("everything failed → error toast, no redirect loop");
  // 11. 期限切れの状態は無視
  p = await newPage(`sessionStorage.setItem('wktFallback:${ID}',JSON.stringify({at:1,servers:['invidious','acethinker'],edu:true}))`);
  await p.goto(`${base}/wkt/watch/${ID}?mock=bad`);
  await p.waitForURL(/server=acethinker/, { timeout: 15000 }); ok("stale fallback state (expired) is ignored");
  // 12. 埋め込み (iframe) でも動く
  p = await newPage();
  await p.setContent(`<iframe id=f src="${base}/wkt/watch/${ID}" width=700 height=500></iframe>`);
  const fr = p.frameLocator("#f"); await fr.locator(".wkt-px").waitFor({ timeout: 8000 }); ok("works inside an iframe (embedding)");

  // 13. 音あり自動再生がブロックされる環境 → ミュートで再生、音量設定は汚さない
  {
    const b2 = await chromium.launch({ args: ["--autoplay-policy=document-user-activation-required"] });
    const c2 = await b2.newContext(); const q = await c2.newPage();
    await q.goto(`${base}/wkt/watch/${ID}?autoplay=1`);
    await q.waitForFunction(() => { const v = document.getElementById("video"); return !v.paused && v.currentTime > 0.3; }, null, { timeout: 10000 });
    assert.equal(await q.evaluate(() => document.getElementById("video").muted), true);
    assert.ok(await q.locator(".toast", { hasText: "ミュートで再生" }).count()); ok("autoplay blocked → plays muted + explains");
    assert.equal(await q.evaluate(() => localStorage.getItem("wktVolume")), null); ok("forced mute is not saved as the user's volume");
    await q.keyboard.press("m"); await q.waitForTimeout(200);
    assert.equal(await q.evaluate(() => JSON.parse(localStorage.getItem("wktVolume") || "{}").m), false); ok("unmuting afterwards is saved normally");
    await b2.close();
  }
  await browser.close(); server.close();
  console.log("player e2e OK", n);
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
