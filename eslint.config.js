"use strict";

// 既存コードを一度に大規模リファクタリングせず、構文上の危険なミスを
// 検出できる最小限の ESLint 設定。ブラウザ側のグローバル変数は no-undef で
// 判定せず、Node / ブラウザの両方で動くファイルを同じ設定で検査する。
module.exports = [
  {
    ignores: ["node_modules/**", "coverage/**", ".git/**", "views/**", "public/js/tailwindcss.js"],
  },
  {
    files: ["**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "commonjs",
    },
    rules: {
      "no-undef": "off",
      // 未使用変数は既存コードに多く、一括修正は挙動変更のリスクが高いため
      // 当面は無効にする。no-unreachable / no-dupe-keys は有効のまま検査する。
      "no-unused-vars": "off",
      "no-unreachable": "error",
      "no-dupe-keys": "error",
    },
  },
];
