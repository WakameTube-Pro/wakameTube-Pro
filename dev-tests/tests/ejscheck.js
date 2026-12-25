// 簡易EJSチェック: (1) テンプレートをJSにコンパイルして構文を確認 (2) EJSタグを除いたHTMLの <script> 内を構文確認
const fs = require("fs");
function compile(src) {
  let js = "let __o='';\n";
  const re = /<%([=\-#_]?)([\s\S]*?)-?%>/g;
  let last = 0, m;
  while ((m = re.exec(src))) {
    js += "__o+=" + JSON.stringify(src.slice(last, m.index)) + ";\n";
    const t = m[1], code = m[2];
    if (t === "=" ) js += "__o+=String(" + code + ");\n";
    else if (t === "-") js += "__o+=(" + code + ");\n";
    else if (t === "#") { /* comment */ }
    else js += code + "\n";
    last = re.lastIndex;
  }
  js += "__o+=" + JSON.stringify(src.slice(last)) + ";\n";
  return js;
}
let bad = 0;
for (const f of process.argv.slice(2)) {
  const src = fs.readFileSync(f, "utf8");
  try { new Function("locals", "with(locals||{}){" + compile(src) + "}"); }
  catch (e) { console.log("NG(ejs)", f, e.message); bad++; continue; }
  const html = src.replace(/<%[\s\S]*?%>/g, "0");
  const re = /<script((?:\s[^>]*?)?)>([\s\S]*?)<\/script>/g;
  let m, n = 0;
  while ((m = re.exec(html))) {
    if (/\bsrc=/.test(m[1]) || /type="application\/json"/.test(m[1])) continue;
    n++;
    try { new Function(m[2]); } catch (e) { console.log("NG(script)", f, "#" + n, e.message); bad++; }
  }
  console.log("ok", f, "inline scripts:", n);
}
process.exit(bad ? 1 : 0);
