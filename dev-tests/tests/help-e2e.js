const fs=require("fs"),path=require("path"),assert=require("assert");
const {chromium}=require("playwright");
function compile(src){let js="let __o='';\n";const re=/<%([=\-#_]?)([\s\S]*?)-?%>/g;let last=0,m;while((m=re.exec(src))){js+="__o+="+JSON.stringify(src.slice(last,m.index))+";\n";const t=m[1],c=m[2];if(t==="=")js+="__o+=String("+c+");\n";else if(t==="-")js+="__o+=("+c+");\n";else if(t!=="#")js+=c+"\n";last=re.lastIndex;}return js+"__o+="+JSON.stringify(src.slice(last))+";\nreturn __o;";}
const html=new Function("locals","with(locals||{}){"+compile(fs.readFileSync(path.join(__dirname,"../src/views/blog/wkthelp.ejs"),"utf8"))+"}")({});
let n=0;const ok=s=>{n++;console.log("  ✓",s)};
(async()=>{
  const b=await chromium.launch();const p=await b.newPage({viewport:{width:900,height:900}});const errs=[];p.on("pageerror",e=>errs.push(e.message));
  await p.route("**/*",r=>{const u=r.request().url();
    if(u.includes("jquery-3")) return r.fulfill({contentType:"text/javascript",body:"window.$=window.jQuery=function(f){if(typeof f==='function'){document.addEventListener('DOMContentLoaded',f);return}const els=typeof f==='string'?Array.from(document.querySelectorAll(f)):[f];const w={ready(fn){document.addEventListener('DOMContentLoaded',fn);return w},click(fn){els.forEach(e=>e.addEventListener('click',function(ev){fn.call(this,ev)}));return w},next(s){return $(els[0].nextElementSibling)},find(s){return $(els[0].querySelector(s))},toggleClass(c){els.forEach(e=>e.classList.toggle(c));return w},hasClass(c){return els[0].classList.contains(c)}};return w};"});
    if(u.endsWith("/js/tailwindcss.js")) return r.fulfill({contentType:"text/javascript",body:"document.head.insertAdjacentHTML('beforeend','<style>.hidden{display:none}</style>')"});
    if(u==="http://t.local/p.html") return r.fulfill({contentType:"text/html",body:html.replace('<script src="/js/tube.js"></script>','<script>function wktHeader(){}</script>')});
    return r.fulfill({status:204,body:""});});
  await p.goto("http://t.local/p.html");
  assert.equal(await p.locator(".faq-section").count(),8);ok("8 sections");
  assert.equal(await p.locator(".faq-section > div > .faq-item").count(),44);ok("all 44 items are direct children of their section (no broken nesting)");
  assert.equal(await p.locator(".faq-item .faq-item").count(),0);ok("no nested items");
  const heads=await p.locator(".faq-section h2").allTextContents();console.log("   ",heads.join(" / "));
  assert.equal(await p.locator('nav a[href^="#cat-"]').count(),8);
  for(const a of await p.locator('nav a[href^="#cat-"]').evaluateAll(l=>l.map(x=>x.getAttribute("href")))) assert.equal(await p.locator(a).count(),1,a);ok("nav anchors all resolve");
  // accordion
  const first=p.locator(".faq-item").first();await first.locator(".faq-btn").click();assert.equal(await first.locator(".faq-content").isVisible(),true);assert.equal(await first.locator(".faq-btn").getAttribute("aria-expanded"),"true");
  await first.locator(".faq-btn").click();assert.equal(await first.locator(".faq-content").isVisible(),false);ok("accordion opens/closes (aria-expanded updated)");
  // search
  await p.fill("#search","字幕");await p.waitForTimeout(100);
  const vis=await p.locator(".faq-item:visible").count();const secs=await p.locator(".faq-section:visible").count();
  assert.ok(vis>=2&&vis<42);assert.ok(secs<8&&secs>=1);ok(`search hides non-matching items (${vis}) and empty sections (${secs} left)`);
  await p.fill("#search","zzzz存在しない");await p.waitForTimeout(100);assert.equal(await p.locator(".faq-section:visible").count(),0);
  await p.fill("#search","");await p.waitForTimeout(100);assert.equal(await p.locator(".faq-section:visible").count(),8);ok("clearing search restores everything");
  await p.fill("#search","ZZzzzzNN");await p.waitForTimeout(100);assert.ok(await p.locator('a[href="https://scratch.mit.edu/users/ZZzzzzNN/"]').count()>=2);ok("Scratch account link present (contact items)");
  assert.deepEqual(errs,[]);ok("no JS errors");
  // 中身: 古い項目が欠けていない
  const before=fs.readFileSync(path.join(__dirname,"../wkthelp.before.ejs"),"utf8");
  const oldTitles=[...before.matchAll(/<span class="faq-title">(.*?)<\/span>/g)].map(m=>m[1].trim());
  const nowTitles=await p.locator(".faq-title").allTextContents();
  for(const t of oldTitles) assert.ok(nowTitles.map(x=>x.trim()).includes(t),"lost: "+t);ok("every original FAQ item is still there ("+oldTitles.length+")");
  await b.close();console.log("help e2e OK",n);
})().catch(e=>{console.error("FAIL",e);process.exit(1)});
