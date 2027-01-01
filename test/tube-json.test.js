"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");

const views = [
  "views/tube/back/search.ejs",
  "views/tube/opu/search.ejs",
  "views/tube/channel.ejs",
  "views/tube/watch.ejs",
  "views/tube/umekomi/edu.ejs",
  "views/tube/umekomi/nocookie.ejs",
];

function jsonExpressions(file) {
  const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  return [...source.matchAll(/<%-([\s\S]*?)%>/g)]
    .map((match) => match[1].trim())
    .filter((expression) => expression.includes("JSON.stringify"));
}

function renderExpression(expression, data, file) {
  return ejs.render(`<%- ${expression} %>`, data, { filename: path.join(__dirname, "..", file) });
}

const hostile = `</script><script>alert("x")</script>&"\u2028\u2029`;
const hostileData = {
  query: hostile,
  channelId: hostile,
  videoId: hostile,
  fallbackMessage: hostile,
  eduParamData: { edurl: hostile },
  defaultParamName: hostile,
  currentParamId: hostile,
  videoInfo: { title: hostile, channelName: hostile },
};

// これらの値は controller から必ず渡るものと、省略可能なものが混在する。
// videoInfo だけは、config を描画する式に必要な入れ物として用意する。
const minimalData = { videoInfo: { title: "", channelName: "" } };

test("6つの tube view の JSON は hostile な文字列を script 内で安全に保つ", () => {
  for (const file of views) {
    const expressions = jsonExpressions(file);
    assert.ok(expressions.length > 0, file);
    for (const expression of expressions) {
      const output = renderExpression(expression, hostileData, file);
      assert.doesNotMatch(output, /<\/script/i, `${file}: ${expression}`);
      assert.equal(output.includes("\u2028"), false, `${file}: U+2028`);
      assert.equal(output.includes("\u2029"), false, `${file}: U+2029`);
      assert.doesNotThrow(() => JSON.parse(output), `${file}: ${expression}`);
      assert.match(output, /\\u003c/, `${file}: < のエスケープ`);
    }
  }
});

test("省略可能・nullな EJS 値でも JSON 埋め込みを安全に描画する", () => {
  for (const file of views) {
    for (const expression of jsonExpressions(file)) {
      let output;
      assert.doesNotThrow(() => { output = renderExpression(expression, minimalData, file); }, `${file}: ${expression}`);
      assert.doesNotThrow(() => JSON.parse(output), `${file}: ${expression}`);
    }
  }

  const file = "views/tube/watch.ejs";
  const expression = jsonExpressions(file).find((item) => item.includes("fallbackMessage"));
  assert.ok(expression);
  const output = renderExpression(expression, { fallbackMessage: null }, file);
  assert.equal(JSON.parse(output), "");
});
