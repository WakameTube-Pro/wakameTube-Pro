"use strict";
// ツール「Choco-Abema」(ABEMAを見るためのプロキシ)の、公開先URLを決める部品。
//
// Choco-Abema は、ひとつのサーバーとして「ドメインのいちばん上(/)」で動く作りで、
// わかめtube Pro の「/abema」のような途中のパスの下には置けない
// (ABEMAのページが /_next/... のような「/ から始まるURL」を使うため、途中のパスに置くと壊れる)。
// また、作者のコードは「UNLICENSED(使用許諾なし)」で、わざと読めない形に変換されているので、
// このサイトのリポジトリには同梱しない(SolidCraft と同じ考え方)。
//
// そこで、利用者が自分でデプロイした Choco-Abema の公開URLを環境変数 ABEMA_URL に入れ、
// このサイトからはそこへ「新しいタブで開く」リンクだけを出す。ABEMA_URL が無い・正しくないときは、
// リンクは出さず、設定の手順を案内する。

// 環境変数の値から、使ってよいURL(origin だけ。末尾の / なし)を取り出す。使えなければ null。
//   - https:// だけを通す(自分のパソコンでの確認用に、localhost / 127.0.0.1 / [::1] の http:// だけは通す)
//   - ユーザー名・パスワード入りのURLは通さない(https://user:pass@host の形)
//   - パスや ?・# が付いていても、origin だけに直す(リンク先をサイトの一番上に固定する)
function parseAbemaUrl(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text || text.length > 300) return null;
  let u;
  try { u = new URL(text); } catch (e) { return null; }
  if (u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  if (u.protocol === "https:") return u.origin;
  if (u.protocol === "http:" && isLocal) return u.origin;
  return null;
}

// いまの環境変数から公開先URLを返す(呼ぶたびに読む。サーバーを再起動せずにテストできるように)
function getAbemaUrl(env) {
  return parseAbemaUrl((env || process.env).ABEMA_URL);
}

module.exports = { parseAbemaUrl, getAbemaUrl };
