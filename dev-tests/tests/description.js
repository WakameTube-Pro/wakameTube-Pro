const assert=require("assert");
const {fullDescription,descriptionToHtml,unwrapRedirect}=require("../src/server/description.js");
const LONG="https://example.com/path/to/a/very/long/page?id=123&ref=abc&x=%E3%81%82";
// 1) YouTube が省略したテキスト(…) + リンク先に本物
const red=(u)=>"https://www.youtube.com/redirect?event=video_description&redir_token=XYZ&q="+encodeURIComponent(u)+"&v=abc";
let info={secondary_info:{description:{text:"見てね https://example.com/path/to/a/very/lo…\nつづき",runs:[
  {text:"見てね "},{text:"https://example.com/path/to/a/very/lo…",endpoint:{payload:{url:red(LONG)}}},{text:"\nつづき"}]}}};
assert.equal(fullDescription(info),"見てね "+LONG+"\nつづき");console.log("ok: shortened link text restored from endpoint (redirect unwrapped)");
// 2) 別の表示名は保つ
info={secondary_info:{description:{runs:[{text:"公式サイト",endpoint:{payload:{url:red(LONG)}}}]}}};
assert.equal(fullDescription(info),"公式サイト");console.log("ok: custom link labels kept");
// 3) metadata.url の形・直リンク
info={secondary_info:{description:{runs:[{text:"https://a.example/x…",endpoint:{metadata:{url:"https://a.example/xyz/full"}}}]}}};
assert.equal(fullDescription(info),"https://a.example/xyz/full");console.log("ok: metadata.url form");
// 4) リンク情報が無く省略が残る → basic_info.short_description を使う
info={secondary_info:{description:{text:"x https://b.example/long/pa…"}},basic_info:{short_description:"x https://b.example/long/path/full"}};
assert.equal(fullDescription(info),"x https://b.example/long/path/full");console.log("ok: falls back to short_description when still truncated");
// 5) 省略が無ければ通常のテキスト (short_description が同じ長さ以下なら変えない)
info={secondary_info:{description:{text:"plain https://c.example/ok"}},basic_info:{short_description:"plain https://c.example/ok"}};
assert.equal(fullDescription(info),"plain https://c.example/ok");
assert.equal(fullDescription({}),"");assert.equal(fullDescription(null),"");console.log("ok: plain / empty / null");
// 6) 悪意ある endpoint (javascript:, 非http) は使わない
info={secondary_info:{description:{runs:[{text:"https://evil.example/…",endpoint:{payload:{url:"javascript:alert(1)"}}}]}}};
assert.equal(fullDescription(info),"https://evil.example/…");console.log("ok: non-http endpoint ignored");
assert.equal(unwrapRedirect("https://www.youtube.com/redirect?q=javascript%3Aalert(1)"),"https://www.youtube.com/redirect?q=javascript%3Aalert(1)");
// --- HTML
let h=descriptionToHtml("見て: "+LONG+" です。\n次");
assert.ok(h.includes('href="'+LONG.replace(/&/g,"&amp;")+'"'));assert.ok(h.includes("</a> です。<br>次"));console.log("ok: full long URL linked, trailing text/newline kept");
h=descriptionToHtml("(see https://x.example/a_(b)) and https://x.example/c.");
assert.ok(h.includes('href="https://x.example/a_(b)"'),h);assert.ok(h.includes('</a>)'));assert.ok(h.includes('href="https://x.example/c"'));assert.ok(h.includes('</a>.'));console.log("ok: parentheses paired / trailing punctuation excluded");
h=descriptionToHtml("https://ja.wikipedia.org/wiki/日本語。次");
assert.ok(h.includes('href="https://ja.wikipedia.org/wiki/日本語"'),h);assert.ok(h.includes("</a>。次"));console.log("ok: Japanese characters inside URL, 。 excluded");
h=descriptionToHtml('<script>alert(1)</script> "x" https://e.example/?a="><img src=x onerror=alert(1)>');
assert.ok(!h.includes("<script")&&!h.includes("<img"));assert.ok(!/href="[^"]*[<>']/.test(h));console.log("ok: HTML in description escaped, no injection through href");
h=descriptionToHtml("javascript:alert(1) ftp://x.example http://ok.example");assert.equal((h.match(/<a /g)||[]).length,1);console.log("ok: only http(s) linkified");
console.log("description OK");
