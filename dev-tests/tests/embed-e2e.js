const http=require("http"),fs=require("fs"),path=require("path"),assert=require("assert");
const {chromium}=require("playwright");
const ID="dQw4w9WgXcQ",R1="AAAAAAAAAAA",R2="BBBBBBBBBBB";
let childPort,parentPort;
const childHtml=(mode)=>`<!doctype html><body>child<script>
let started=false;
window.addEventListener('message',e=>{
  let d;try{d=JSON.parse(e.data)}catch(_){return}
  if(d.event==='listening'&&!started){started=true;
    const send=o=>parent.postMessage(JSON.stringify(o),'*');
    send({event:'onStateChange',info:1});
    if(${JSON.stringify(mode)}==='end')setTimeout(()=>send({event:'onStateChange',info:0}),800);
    if(${JSON.stringify(mode)}==='loop')setTimeout(()=>{send({event:'infoDelivery',info:{playerState:1,currentTime:99.8,duration:100}});},800);
    if(${JSON.stringify(mode)}==='loopstate')setTimeout(()=>{send({event:'onStateChange',info:0});setTimeout(()=>send({event:'onStateChange',info:1}),100);},800);
  }
});</script>`;
const parentHtml=(mode,extra="")=>`<!doctype html><body>
<div class="iframe-container"><iframe id="eduFrame" src="http://localhost:${childPort}/embed?mode=${mode}"></iframe></div>
<div id="sidebarRelated"><a href="/wkt/watch/${ID}"><p>self</p></a><a href="/wkt/watch/${R1}"><p>Rel One</p></a><a href="/wkt/watch/${R2}"><p>Rel Two</p></a></div>
${extra}
<script id="wktEmbedConfig" type="application/json">${JSON.stringify({videoId:ID,mode:"edu"})}</script>
<script src="/js/wkt-embed.js"></script></body>`;
const child=http.createServer((q,r)=>{const u=new URL(q.url,"http://x");r.setHeader("Content-Type","text/html");r.end(childHtml(u.searchParams.get("mode")));});
const parent=http.createServer((q,r)=>{const u=new URL(q.url,"http://x");
  if(u.pathname==="/js/wkt-embed.js")return r.end(fs.readFileSync(path.join(__dirname,"../src/public/js/wkt-embed.js")));
  if(u.pathname.startsWith("/wkt/yt/")){r.setHeader("Content-Type","text/html");return r.end("next:"+u.pathname);}
  r.setHeader("Content-Type","text/html");
  // 偽のメッセージ: 別オリジンの別 iframe からの「終了」通知は無視されるはず
  const extra=u.searchParams.get("evil")?`<iframe src="http://localhost:${childPort}/embed?mode=end" style="display:none"></iframe>`:"";
  r.end(parentHtml(u.searchParams.get("mode")||"end",extra));});
let n=0;const ok=s=>{n++;console.log("  ✓",s)};
(async()=>{
  await new Promise(r=>child.listen(0,r));childPort=child.address().port;await new Promise(r=>parent.listen(0,r));parentPort=parent.address().port;
  const b=await chromium.launch();const base="http://localhost:"+parentPort;
  const np=async(setup)=>{const c=await b.newContext();const p=await c.newPage();p.on("pageerror",e=>{throw e});if(setup)await p.addInitScript(setup);return p;};
  let p=await np();
  await p.goto(base+"/page?mode=end");
  await p.waitForSelector(".wkt-px-banner:not([hidden])",{timeout:8000});
  assert.ok((await p.locator(".wkt-px-banner span").textContent()).includes("Rel One"));ok("end event → banner names first related (skips self)");
  await p.waitForURL("**/wkt/yt/edu/"+R1,{timeout:9000});ok("countdown → navigates to next video in same mode (edu)");
  p=await np();await p.goto(base+"/page?mode=end");await p.waitForSelector(".wkt-px-banner:not([hidden])");
  await p.click(".wkt-px-banner button.sub");await p.waitForTimeout(5800);assert.ok(p.url().includes("/page"));ok("cancel stops navigation");
  p=await np("localStorage.setItem('wktAutoNext','false')");await p.goto(base+"/page?mode=end");await p.waitForTimeout(2500);
  assert.equal(await p.locator(".wkt-px-banner").isHidden(),true);assert.equal(await p.locator("#wktAutoNextToggle").isChecked(),false);ok("auto-next OFF respected (persisted)");
  p=await np("sessionStorage.setItem('wktAutoPlayed',JSON.stringify(['"+R1+"']))");await p.goto(base+"/page?mode=end");await p.waitForSelector(".wkt-px-banner:not([hidden])");
  assert.ok((await p.locator(".wkt-px-banner span").textContent()).includes("Rel Two"));ok("already-played videos are skipped");
  p=await np();await p.goto(base+"/page?mode=loop");await p.waitForSelector(".wkt-px-banner:not([hidden])",{timeout:8000});ok("position near duration end (loop setting) also detected");
  p=await np();await p.goto(base+"/page?mode=loopstate");await p.waitForSelector(".wkt-px-banner:not([hidden])",{timeout:8000});await p.waitForTimeout(600);
  assert.equal(await p.locator(".wkt-px-banner").isHidden(),false);ok("countdown continues when loop restarts playback right after end");
  p=await np();await p.goto(base+"/page?mode=none&evil=1");await p.waitForTimeout(2500);
  assert.equal(await p.locator(".wkt-px-banner").isHidden(),true);ok("messages from other frames are ignored");
  p=await np();await p.goto(base+"/page?mode=none");await p.click(".wkt-px button");await p.waitForURL("**/wkt/yt/edu/"+R1);ok("⏭ button goes to next");
  await b.close();child.close();parent.close();console.log("embed e2e OK",n);
})().catch(e=>{console.error("FAIL",e);process.exit(1)});
