const fs=require("fs"),path=require("path"),assert=require("assert");
function compile(src){let js="let __o='';\n";const re=/<%([=\-#_]?)([\s\S]*?)-?%>/g;let last=0,m;while((m=re.exec(src))){js+="__o+="+JSON.stringify(src.slice(last,m.index))+";\n";const t=m[1],c=m[2];if(t==="=")js+="__o+=String("+c+").replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;').replace(/'/g,'&#39;');\n";else if(t==="-")js+="__o+=("+c+");\n";else if(t!=="#")js+=c+"\n";last=re.lastIndex;}return js+"__o+="+JSON.stringify(src.slice(last))+";\nreturn __o;";}
const render=(f,l)=>new Function("locals","with(locals||{}){"+compile(fs.readFileSync(path.join(__dirname,"../src",f),"utf8"))+"}")(l);
const items=[{id:"aaaaaaaaaaa",title:"T</script><b>",index:1},{id:"bad",title:"x",index:2},{id:"bbbbbbbbbbb",title:"U",index:3}];
const html=render("views/tube/playlist.ejs",{info:{title:"PL <x>",author:null},items,playlistId:"PLabc_-1"});
const m=/<script id="wktQueueData" type="application\/json">(.*?)<\/script>/.exec(html);
assert.deepEqual(JSON.parse(m[1]),{id:"PLabc_-1",ids:["aaaaaaaaaaa","bbbbbbbbbbb"]});
assert.ok(html.includes('href="/wkt/watch/aaaaaaaaaaa?list=PLabc_-1&amp;autoplay=1"')||html.includes('autoplay=1'));
assert.ok(!html.includes("<b>")&&!html.includes("PL <x>"));
// 悪意のあるIDでもスクリプトを閉じられない
const html2=render("views/tube/playlist.ejs",{info:{title:"t"},items,playlistId:'x</script><script>alert(1)</script>'});
const m2=/<script id="wktQueueData" type="application\/json">(.*?)<\/script>/.exec(html2);
JSON.parse(m2[1]); assert.ok(!html2.includes("<script>alert(1)"));
console.log("playlist render OK");
