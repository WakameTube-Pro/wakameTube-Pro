const assert=require("assert");
const y=require("../src/server/youtube.js");
const V=(id)=>({type:"Video",id,title:{text:"t"+id},author:{id:"UC"+id,name:"a"}});
const P=(id)=>({type:"Playlist",id,title:{text:"p"+id},author:{}});
const C=(id)=>({type:"Channel",author:{id,name:"c",thumbnails:[{url:"https://yt3.ggpht.com/a"}]}});
const Weird={type:"ShelfVertical"};
// ページを作る: pages = [[items...], [items...], ...]
function mk(pages,i=0,calls){
  return {results:pages[i],has_continuation:i<pages.length-1,
    getContinuation:async()=>{calls&&calls.push(i+1);if(pages[i+1]&&pages[i+1].__fail)throw new Error("net");return mk(pages,i+1,calls);}};
}
(async()=>{
  const calls=[];let lastSearch;
  y.setClient({search:async(q,f)=>{lastSearch={q,f};return mk(scenario,0,calls);}});
  let scenario=[[V("v1xxxxxxxxx"),V("v2xxxxxxxxx"),V("v1xxxxxxxxx"),Weird,P("PL1"),C("UC1")],[V("v2xxxxxxxxx"),V("v3xxxxxxxxx"),C("UC1")],[V("v4xxxxxxxxx")]];
  // 1) 1ページ目: 重複と、表示できない種類が除かれ、続きの合言葉が付く
  let r=await y.search("q",1,{type:"video",bogus:"x"});
  assert.deepEqual(r.results.map(x=>x.id||x.author.id),["v1xxxxxxxxx","v2xxxxxxxxx","PL1","UC1"]);
  assert.match(r.next,/^[a-f0-9]{32}$/);assert.equal(lastSearch.q,"q");assert.equal(lastSearch.f.type,"video");
  console.log("ok first page deduped + token issued");
  // 2) 続き: すでに出したものは除く。次の合言葉は別物 (使い捨て)
  const t1=r.next;
  let m=await y.searchMore(t1);
  assert.deepEqual(m.results.map(x=>x.id||x.author.id),["v3xxxxxxxxx"]);
  assert.match(m.next,/^[a-f0-9]{32}$/);assert.notEqual(m.next,t1);
  console.log("ok more: only unseen items, new token");
  assert.deepEqual(await y.searchMore(t1),{error:"expired"});console.log("ok old token is single-use");
  m=await y.searchMore(m.next);
  assert.deepEqual(m.results.map(x=>x.id),["v4xxxxxxxxx"]);assert.equal(m.next,"");
  console.log("ok last page → no next");
  // 3) 形が違う/存在しない
  for(const bad of [undefined,null,"","abc","../../x","G".repeat(32),"a".repeat(31),["a".repeat(32)]])assert.deepEqual(await y.searchMore(bad),{error:"bad"});
  assert.deepEqual(await y.searchMore("a".repeat(32)),{error:"expired"});
  console.log("ok bad / unknown tokens");
  // 4) 空のページ(全部既出)は、先のページまで進む。ただし試す回数に上限がある
  scenario=[[V("a1xxxxxxxxx")],[V("a1xxxxxxxxx")],[Weird],[V("a1xxxxxxxxx")],[V("a2xxxxxxxxx")],[V("a3xxxxxxxxx")]];
  r=await y.search("q");calls.length=0;
  m=await y.searchMore(r.next);
  assert.deepEqual(calls,[1,2,3]);assert.deepEqual(m.results,[]);assert.ok(m.next,"still has more after 3 empty tries");
  m=await y.searchMore(m.next);assert.deepEqual(m.results.map(x=>x.id),["a2xxxxxxxxx"]);
  console.log("ok empty pages skipped (max 3 tries per call)");
  // 5) 取得失敗: upstream。同じ token でやり直せる (進まない)
  scenario=[[V("b1xxxxxxxxx")],{__fail:1},[V("b2xxxxxxxxx")]];
  scenario[1]=Object.assign([V("b9xxxxxxxxx")],{__fail:true});
  r=await y.search("q");
  assert.deepEqual(await y.searchMore(r.next),{error:"upstream"});
  scenario[1].__fail=false;
  m=await y.searchMore(r.next);assert.deepEqual(m.results.map(x=>x.id),["b9xxxxxxxxx"]);
  console.log("ok upstream failure keeps token usable");
  // 6) 期限切れ
  scenario=[[V("c1xxxxxxxxx")],[V("c2xxxxxxxxx")]];
  r=await y.search("q");
  y.__searchSessions.get(r.next).at=Date.now()-21*60*1000;
  assert.deepEqual(await y.searchMore(r.next),{error:"expired"});
  assert.ok(!y.__searchSessions.has(r.next));console.log("ok expiry (20min)");
  // 7) 深さの上限
  const long=Array.from({length:60},(_,i)=>[V("d"+String(i).padStart(10,"0"))]);
  scenario=long;r=await y.search("q");
  let tok=r.next,n=0,res;
  while(tok){res=await y.searchMore(tok);if(res.error)break;tok=res.next;n++;if(n>100)break;}
  assert.ok(n<=30&&n>=25,"depth cap, n="+n);assert.ok(!res.error);assert.equal(res.next,"");
  console.log("ok depth cap, loads:",n);
  // 8) 同時リクエスト(連打): 二重に進まない
  scenario=[[V("e1xxxxxxxxx")],[V("e2xxxxxxxxx")],[V("e3xxxxxxxxx")]];
  r=await y.search("q");
  const [a,b]=await Promise.all([y.searchMore(r.next),y.searchMore(r.next)]);
  const oks=[a,b].filter(x=>!x.error);assert.equal(oks.length,1);assert.equal(oks[0].results[0].id,"e2xxxxxxxxx");
  console.log("ok concurrent same-token requests don't double-advance");
  // 9) メモリ: セッション数に上限
  scenario=[[V("f1xxxxxxxxx")],[V("f2xxxxxxxxx")]];
  for(let i=0;i<250;i++)await y.search("q");
  assert.ok(y.__searchSessions.size<=100,"sessions "+y.__searchSessions.size);console.log("ok session cap",y.__searchSessions.size);
  // 10) 続きが無い検索は token を作らない
  scenario=[[V("g1xxxxxxxxx")]];r=await y.search("q");assert.equal(r.next,"");console.log("ok no continuation → empty next");
  // 11) 検索自体が失敗 → null (ytsr へフォールバック)
  y.setClient({search:async()=>{throw new Error("x")}});assert.equal(await y.search("q"),null);console.log("ok search failure → null");
  console.log("search-more OK");
})().catch(e=>{console.error(e);process.exit(1)});
