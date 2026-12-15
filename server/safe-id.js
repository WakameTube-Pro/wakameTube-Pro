"use strict";
// URL の :id をそのままテンプレート名 (res.render) や外部URLに埋め込む前の確認用。
// Express は :id の %2F を "/" に戻すので、"..%2F..%2F" のような値で views の外まで辿れてしまう。
// 英数字・ハイフン・アンダースコアだけを許可する (全ての views / ゲーム / ツールのIDがこの形)。
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

function isSafeId(id) {
  return typeof id === "string" && SAFE_ID.test(id);
}

// YouTube の動画ID (11文字)
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function isVideoId(id) {
  return typeof id === "string" && VIDEO_ID.test(id);
}

module.exports = { isSafeId, isVideoId };
