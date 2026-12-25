const http=require("http"),fs=require("fs"),path=require("path");
const {chromium}=require("playwright");
const buf=fs.readFileSync(path.join(__dirname,"fx/good.webm"));
const W=fs.readFileSync(path.join(__dirname,'../src/views/tube/watch.ejs'),'utf8');const REAL=`document.addEventListener('keydown',function(event){const a=document.activeElement;if(a.tagName==='INPUT'||a.tagName==='TEXTAREA')return;if(event.code==='Space'){event.preventDefault();if(video.paused)video.play();else video.pause();}if(event.key==='ArrowRight')video.currentTime+=10;});`;
const html=`<!doctype html><body><video id=video controls width=320 preload=auto><source src="/g.webm" type="video/webm"></video><button id=b>b</button>
<script>
const video=document.getElementById('video');
window.log=[];
['play','pause'].forEach(n=>video.addEventListener(n,()=>log.push(n)));
function toggleFullScreen(){}
${REAL}
</script></body>`;
const srv=http.createServer((q,r)=>{if(q.url==="/g.webm"){const m=/bytes=(\d+)-(\d*)/.exec(q.headers.range||"");if(m){const s=+m[1],e=m[2]?+m[2]:buf.length-1;r.writeHead(206,{"Content-Type":"video/webm","Content-Range":`bytes ${s}-${e}/${buf.length}`,"Accept-Ranges":"bytes","Content-Length":e-s+1});return r.end(buf.slice(s,e+1));}r.writeHead(200,{"Content-Type":"video/webm","Accept-Ranges":"bytes","Content-Length":buf.length});return r.end(buf);}r.setHeader("Content-Type","text/html");r.end(html);});
(async()=>{await new Promise(r=>srv.listen(0,r));const b=await chromium.launch({args:["--autoplay-policy=no-user-gesture-required"]});const p=await b.newPage();
await p.goto("http://localhost:"+srv.address().port+"/");await p.waitForFunction(()=>video.readyState>=3);
let bad=0;
for (const focus of ["body","video-click","video-focus"]) {
  await p.evaluate(()=>{video.pause();video.currentTime=10;document.activeElement.blur();});
  if(focus==="video-click"){await p.mouse.click(100,60);await p.waitForTimeout(300);}
  if(focus==="video-focus"){await p.evaluate(()=>video.focus());}
  await p.evaluate(()=>{video.play();});await p.waitForTimeout(300);
  await p.evaluate(()=>{log.length=0});
  await p.keyboard.press("Space");await p.waitForTimeout(700);
  const r1=await p.evaluate(()=>({paused:video.paused,log:log.slice()}));
  await p.keyboard.press("Space");await p.waitForTimeout(500);
  const r2=await p.evaluate(()=>({paused:video.paused}));
  await p.evaluate(()=>{video.pause();video.currentTime=10});await p.waitForTimeout(100);
  await p.keyboard.press("ArrowRight");await p.waitForTimeout(150);
  const t=await p.evaluate(()=>video.currentTime);
  const good=r1.paused&&r1.log.join()==="pause"&&!r2.paused&&Math.abs(t-20)<0.5;
  if(!good)bad++;
  console.log(good?"OK ":"NG ",focus,"play→Space:",JSON.stringify(r1),"→Space again paused=",r2.paused,"| →key from 10:",t.toFixed(1));
}
process.exitCode=bad?1:0;
await b.close();srv.close();})();
