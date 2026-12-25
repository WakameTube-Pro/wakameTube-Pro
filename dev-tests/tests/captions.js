const assert=require("assert"),Module=require("module");
const calls=[];let scenario={};
const fakeAxios={get:async(url,opts)=>{calls.push(url);
  if(scenario.invDown)throw new Error("down");
  if(/\/api\/v1\/captions\/[\w-]{11}$/.test(url))return{data:{captions:[{label:"English",language_code:"en",url:"/x"},{label:"日本語",language_code:"ja",url:"/y"},{label:"bad",language_code:"<script>"}]}};
  if(/\/api\/v1\/captions\/[\w-]{11}\?/.test(url)){if(scenario.badVtt)return{data:"<html>no</html>"};return{data:"WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nhi\n"};}
  throw new Error("unexpected "+url);}};
const orig=Module._load;
Module._load=function(req,...a){
  if(req==="axios")return fakeAxios;
  if(/wakame\.js$/.test(req))return{getInvidiousInstances:async()=>scenario.instances||["https://inv1.example.org","http://insecure.example.org","https://127.0.0.1","https://inv2.example.org"]};
  if(/safe-url\.js$/.test(req)){const r=orig.call(this,req,...a);return{...r,safeAxiosOptions:(x)=>x};}
  return orig.call(this,req,...a);};
const y=require("../src/server/youtube.js");
(async()=>{
  // 1) YouTube の一覧が取れない(この環境は youtubei.js が無い) → Invidious の一覧
  let t=await y.getCaptionTracks("dQw4w9WgXcQ");
  assert.deepEqual(y.publicCaptionTracks(t).map(x=>x.lang),["en","ja"]);console.log("ok list falls back to Invidious (invalid language_code dropped)");
  assert.ok(calls.every(u=>u.startsWith("https://inv1.example.org")||u.startsWith("https://inv2")),"only public https instances: "+calls);console.log("ok non-https / private instances skipped");
  assert.ok(!JSON.stringify(y.publicCaptionTracks(t)).includes("base_url"));
  // 2) 本文
  let v=await y.getCaptionVtt("dQw4w9WgXcQ",1,"");assert.ok(v.startsWith("WEBVTT"));
  assert.ok(calls.some(u=>u.includes("label=%E6%97%A5%E6%9C%AC%E8%AA%9E")));console.log("ok vtt fetched from Invidious by label");
  v=await y.getCaptionVtt("dQw4w9WgXcQ",0,"ja");assert.ok(calls.at(-1).includes("tlang=ja"));console.log("ok tlang passed through");
  v=await y.getCaptionVtt("dQw4w9WgXcQ",0,"ja&evil=1");assert.ok(!calls.at(-1).includes("evil"));console.log("ok malicious tlang dropped");
  // 3) YouTube のトラックがあるが本文取得が失敗 → Invidious に切り替わる
  y.__captionCache.set("aaaaaaaaaaa",{at:Date.now(),tracks:[{index:0,lang:"en",name:"English",auto:false,translatable:true,base_url:"https://www.youtube.com/api/timedtext?v=aaaaaaaaaaa"}]});
  global.fetch=async()=>({ok:false,status:429,text:async()=>""});
  v=await y.getCaptionVtt("aaaaaaaaaaa",0,"");assert.ok(v.startsWith("WEBVTT"));console.log("ok YouTube timedtext fails (429) → Invidious fallback");
  global.fetch=async()=>({ok:true,status:200,text:async()=>""}); // 200 で空 (PO token が無いときの典型)
  v=await y.getCaptionVtt("aaaaaaaaaaa",0,"");assert.ok(v.startsWith("WEBVTT"));console.log("ok YouTube returns empty body → Invidious fallback");
  let used=false;global.fetch=async(u)=>{used=true;return{ok:true,status:200,text:async()=>"WEBVTT\n\nyt"}};
  const before=calls.length;v=await y.getCaptionVtt("aaaaaaaaaaa",0,"");assert.equal(v,"WEBVTT\n\nyt");assert.equal(calls.length,before);console.log("ok YouTube success does not touch Invidious");
  // 4) 取得元が YouTube 以外 → 拒否して代替へ(外部URLは叩かない)
  y.__captionCache.set("bbbbbbbbbbb",{at:Date.now(),tracks:[{index:0,lang:"en",name:"English",auto:false,translatable:false,base_url:"https://evil.example.com/x"}]});
  used=false;global.fetch=async()=>{used=true;return{ok:true,status:200,text:async()=>"WEBVTT"}};
  await y.getCaptionVtt("bbbbbbbbbbb",0,"");assert.equal(used,false);console.log("ok non-YouTube base_url never fetched");
  // 5) どちらもだめ → 502 / 一覧は空
  scenario={invDown:true};global.fetch=async()=>({ok:false,status:429,text:async()=>""});
  await assert.rejects(()=>y.getCaptionVtt("aaaaaaaaaaa",0,""),e=>e.status===502);
  t=await y.getCaptionTracks("ccccccccccc");assert.deepEqual(t,[]);console.log("ok everything down → 502 / empty list (no throw)");
  scenario={badVtt:true};
  await assert.rejects(()=>y.getCaptionVtt("dQw4w9WgXcQ",0,""),e=>e.status===502);console.log("ok non-VTT body rejected");
  await assert.rejects(()=>y.getCaptionVtt("dQw4w9WgXcQ",9,""),e=>e.status===404);console.log("ok bad index → 404");
  console.log("captions OK");
})().catch(e=>{console.error("FAIL",e);process.exit(1)});
