const http=require("http"),fs=require("fs"),path=require("path"),zlib=require("zlib");
const {chromium}=require("playwright");
const F=path.join(__dirname,"../src/views/game/games/minecraft.html");
const srv=http.createServer((req,res)=>{
  if(req.url==="/game/games/minecraft"){res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Content-Encoding":"gzip","Cache-Control":"private, no-cache"});return fs.createReadStream(F).pipe(zlib.createGzip({level:1})).pipe(res);}
  if(req.url==="/hub"){res.writeHead(200,{"Content-Type":"text/html"});return res.end('<iframe id=f src="/game/games/minecraft" style="width:1000px;height:600px" allow="fullscreen;pointer-lock;gamepad"></iframe>');}
  res.writeHead(204).end();
});
srv.listen(0,async()=>{
  const port=srv.address().port;
  const b=await chromium.launch({args:["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"]});
  const p=await b.newPage({viewport:{width:1100,height:700}});
  const errs=[],reqs=[];p.on("pageerror",e=>errs.push(e.message));p.on("console",m=>{if(m.type()==="error")errs.push("console: "+m.text())});
  p.on("request",r=>{const u=r.url();if(!u.startsWith("http://localhost")&&!u.startsWith("data:")&&!u.startsWith("blob:"))reqs.push(u)});
  const t0=Date.now();
  await p.goto(`http://localhost:${port}/hub`,{waitUntil:"load",timeout:120000});
  const fr=p.frameLocator("#f");
  await p.waitForTimeout(5000);
  const frame=p.frames().find(f=>f.url().endsWith("/game/games/minecraft"));
  const info=await frame.evaluate(()=>({title:document.title,canvases:document.querySelectorAll("canvas").length,body:document.body.innerText.slice(0,120).replace(/\s+/g," ")}));
  console.log("loaded in",Date.now()-t0,"ms",JSON.stringify(info));
  console.log("external requests:",reqs.length?reqs.slice(0,5):"none");
  console.log("errors:",errs.length?errs.slice(0,5):"none");
  await b.close();srv.close();
});
