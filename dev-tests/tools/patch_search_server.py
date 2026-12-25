p='server/youtube.js'
s=open(p,encoding='utf-8').read()
a=s.index('async function search(q, page = 1, filters = {}) {')
b=s.index('// ---- 字幕 ----')
new='''// ---- 「もっと読み込む」の続き ----
// 1ページ目を返すときに、「この続きから」を表す合言葉(token)を発行してメモリに置く。
// 画面は token を送るだけで、前の取得結果の続き(次の1ページ分)だけを受け取れる(毎回、最初から取り直さない)。
//   - token は推測できない乱数。有効期限 20分。メモリに置く数は上限つき(古いものから捨てる)
//   - 続きの深さにも上限がある(延々と取得し続けないため)
//   - すでに画面に出した動画・再生リスト・チャンネルは、サーバー側でも除く
const SEARCH_SESSION_TTL_MS = 20 * 60 * 1000;
const SEARCH_SESSION_MAX = 300;
const SEARCH_SESSION_MAX_DEPTH = 30;   // 続きを取れる回数の上限
const SEARCH_MORE_TRIES = 3;           // 1回の「もっと読み込む」で、結果が空だったときにさらに先へ進む回数
const searchSessions = new Map(); // token -> { res, seen:Set, depth, at }

// 結果1件を区別するための印 (種類:ID)。画面の data-key と同じ形
function searchKeyOf(item) {
  if (!item || typeof item.type !== 'string') return null;
  if (item.type.endsWith('Video')) return item.id ? 'Video:' + item.id : null;
  if (item.type.endsWith('Playlist')) return item.id ? 'Playlist:' + item.id : null;
  if (item.type.endsWith('Channel')) return item.author && item.author.id ? 'Channel:' + item.author.id : null;
  return null;
}

// 画面に出せる(動画・再生リスト・チャンネル)ものだけにして、seen にあるものと、重複を除く。seen には追加していく
function pickNewSearchItems(items, seen) {
  const out = [];
  for (const item of items) {
    const key = searchKeyOf(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function pruneSearchSessions(now) {
  for (const [k, v] of searchSessions) {
    if (now - v.at > SEARCH_SESSION_TTL_MS) searchSessions.delete(k);
  }
  while (searchSessions.size >= SEARCH_SESSION_MAX) {
    searchSessions.delete(searchSessions.keys().next().value); // Map は挿入順なので、先頭が一番古い
  }
}

function newSearchToken(res, seen, depth) {
  const now = Date.now();
  pruneSearchSessions(now);
  const token = require('crypto').randomBytes(16).toString('hex');
  searchSessions.set(token, { res, seen, depth, at: now });
  return token;
}

// page ページ目までの検索結果を、まとめて返す ({ results, next })。
// next は「もっと読み込む」の続きの合言葉 (続きが無ければ空文字)。
// (2ページ目以降は、youtubei.js の「次のページ」を順にたどって取得する。
//  /wkt/s?p=N のアドレスでも開けるように、N ページ分をまとめて返す動きは残してある)
// 取得に失敗したときは null を返す(呼び出し側で ytsr にフォールバックする)。
async function search(q, page = 1, filters = {}) {
  if (!q || typeof q !== 'string') return;
  try {
    const yt = await getClient();
    const pages = Math.min(Math.max(1, Math.floor(Number(page)) || 1), MAX_SEARCH_PAGES);
    let res = await yt.search(q, toYoutubeiSearchFilters(filters));
    let items = Array.from(res?.results || []);
    for (let i = 1; i < pages; i++) {
      if (!res.has_continuation) break; // もう次のページが無い
      res = await res.getContinuation();
      items = items.concat(Array.from(res?.results || []));
    }
    // 画面が使うのは results (と、続きの合言葉 next) だけ
    const seen = new Set();
    const results = pickNewSearchItems(items.map(toSearchResult).map(markClassicLive), seen);
    const next = res && res.has_continuation ? newSearchToken(res, seen, pages) : '';
    return { results, next };
  } catch (error) {
    return null;
  }
}

// 「もっと読み込む」: token の続きを1ページ分取得する。
// 成功: { results, next }  失敗: { error: 'bad' | 'expired' | 'upstream' }
//   bad      … token の形が違う
//   expired  … token が無い・期限切れ・続きの回数の上限に達した (画面は「ページを読み込み直す」を案内する)
//   upstream … YouTube から取れなかった (同じ token でもう一度試せる)
async function searchMore(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) return { error: 'bad' };
  const now = Date.now();
  const sess = searchSessions.get(token);
  if (!sess || now - sess.at > SEARCH_SESSION_TTL_MS) {
    searchSessions.delete(token);
    return { error: 'expired' };
  }
  if (sess.busy) return { error: 'upstream' }; // 同じ token の同時リクエスト (連打) は、二重に進めない
  if (sess.depth >= SEARCH_SESSION_MAX_DEPTH || !sess.res || !sess.res.has_continuation) {
    searchSessions.delete(token);
    return { error: 'expired' };
  }
  sess.busy = true;
  try {
    let res = sess.res;
    const seen = new Set(sess.seen); // 失敗したときに、元の状態を壊さないよう、コピーの上で進める
    let depth = sess.depth;
    let results = [];
    for (let i = 0; i < SEARCH_MORE_TRIES; i++) {
      if (!res.has_continuation || depth >= SEARCH_SESSION_MAX_DEPTH) break;
      res = await res.getContinuation();
      depth++;
      const raw = Array.from(res?.results || []).map(toSearchResult).map(markClassicLive);
      results = pickNewSearchItems(raw, seen);
      if (results.length > 0) break; // 出せるものがあれば、そこまで。無ければ、もう1つ先を試す
    }
    // 古い token はここで使い終わり。続きがあれば新しい token を発行する (同じ token で二度進むことは無い)
    searchSessions.delete(token);
    const more = res.has_continuation && depth < SEARCH_SESSION_MAX_DEPTH;
    const next = more ? newSearchToken(res, seen, depth) : '';
    return { results, next };
  } catch (error) {
    sess.busy = false;
    return { error: 'upstream' };
  }
}

'''
s=s[:a]+new+s[b:]
s=s.replace("  search,\n  sanitizeSearchFilters,","  search,\n  searchMore,\n  __searchSessions: searchSessions, // テスト用\n  sanitizeSearchFilters,",1)
open(p,'w',encoding='utf-8').write(s)
