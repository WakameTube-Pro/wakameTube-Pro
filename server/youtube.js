// ─────────────────────────────────────────────────────────────
// YouTubeクライアント(youtubei.js)の管理
//
// ・準備(Innertube.create)は重いので、1回だけ行って使い回す
// ・準備中にアクセスが来たら、失敗させずに「準備が終わるまで待たせる」
// ・準備に失敗したら、次のアクセスで自動的にやり直す
// ・セッション情報とプレイヤーJSは一時フォルダにキャッシュし、
//   同じサーバー(インスタンス)が生きている間は次回の準備を省く
// ─────────────────────────────────────────────────────────────
const backup = require("./yt-backup.js");

let client = null;        // 準備ができたクライアント
let clientPromise = null; // 準備中の「約束」(同時に何人来ても、準備は1回だけ)

// ─────────────────────────────────────────────────────────────
// 1回のアクセスが、準備の完了を待つ最大時間(ミリ秒)
//
// サーバーレスは、関数の制限時間を過ぎると強制終了されてエラーも返せない。
// そこで「制限時間 − 余裕(3秒)」まで待ち、それでも終わらなければ自分でエラーを返す。
//   ・Netlify … 同期関数の制限は60秒
//   ・Vercel  … Fluid Compute有効時は300秒(Hobbyの既定・上限)
//   ・Render/Railwayなどの常駐サーバー … 制限がないので20秒
// ※ Vercelの制限が違う場合(古いプロジェクトでFluid Computeが無効など)は、
//   環境変数 YT_INIT_WAIT_MS(単位: ミリ秒)で好きな値を指定できる。
// ─────────────────────────────────────────────────────────────
const SAFETY_MARGIN_MS = 3000;

function detectInitWaitMs() {
  const manual = Number(process.env.YT_INIT_WAIT_MS);
  if (Number.isFinite(manual) && manual > 0) return manual;
  // Netlifyの関数の実行中は SITE_ID などが入っている(NETLIFY はビルド時のみ)
  if (process.env.NETLIFY || process.env.SITE_ID) return 60000 - SAFETY_MARGIN_MS;
  if (process.env.VERCEL) return 300000 - SAFETY_MARGIN_MS;
  return 20000;
}

const INIT_WAIT_MS = detectInitWaitMs();

// キャッシュの読み書きに失敗しても、動画の取得そのものは止めないための包み。
class SafeCache {
  constructor(inner) {
    this.inner = inner;
  }
  get cache_dir() {
    return this.inner.cache_dir;
  }
  async get(key) {
    try { return await this.inner.get(key); } catch (e) { return undefined; }
  }
  async set(key, value) {
    try { await this.inner.set(key, value); } catch (e) { /* 保存できなくても続行 */ }
  }
  async remove(key) {
    try { await this.inner.remove(key); } catch (e) { /* 無視 */ }
  }
}

async function createClient() {
  const { Innertube, UniversalCache } = await import("youtubei.js");
  return Innertube.create({
    lang: "ja",
    location: "JP",
    // false = 一時フォルダ(/tmp)に保存。Vercel/Netlifyでも書き込める場所。
    // (true にすると node_modules の中に保存しようとして、書き込めずに失敗する)
    cache: new SafeCache(new UniversalCache(false))
  });
}

// 準備を始める(すでに始まっていれば、その「約束」をそのまま返す)
function startInit() {
  if (!clientPromise) {
    clientPromise = createClient()
      .then((c) => {
        client = c;
        return c;
      })
      .catch((e) => {
        clientPromise = null; // 失敗したので、次のアクセスでやり直せるようにする
        throw e;
      });
  }
  return clientPromise;
}

// クライアントを受け取る。準備中なら終わるまで待つ。
async function getClient() {
  if (client) return client;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("YouTubeクライアントの準備が時間内に終わりませんでした。")),
      INIT_WAIT_MS
    );
  });
  try {
    // 時間切れになっても、準備そのものは裏で続く(次のアクセスが同じ準備を待てる)
    return await Promise.race([startInit(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// 互換用: 外から作ったクライアントを直接セットする場合
function setClient(newClient) {
  client = newClient;
  clientPromise = Promise.resolve(newClient);
}

// YouTube CDN の直リンクを /wkt/back 経由のプロキシリンクに変換する
// （動画サムネと同様、i.ytimg.com / yt3.ggpht.com / *.googleusercontent.com への
//   直アクセスはブロックされることがあるため）
function toProxyThumb(url) {
  if (!url) return '';
  try {
    const u = new URL(url);
    // i.ytimg.com / i0〜i9.ytimg.com: pathname が元々 "/vi/{videoId}/{quality}" や
    // リリース(アルバム)カバーの "/s_p/{id}/{quality}" 形式なので、
    // back.js の "/vi*" "/s_p/*" ルートにそのまま乗るよう pathname をそのまま付与。
    // ただし "/s_p/" は番号付きサブドメイン間でミラーされておらず、元のホストに
    // そのまま当てないと404になるため、__h に元のホスト名を付けて back.js に伝える。
    if (/^i\d*\.ytimg\.com$/.test(u.hostname)) {
      if (u.pathname.startsWith('/s_p/')) {
        const params = new URLSearchParams(u.search);
        params.set('__h', u.hostname);
        return `/wkt/back${u.pathname}?${params.toString()}`;
      }
      return `/wkt/back${u.pathname}${u.search}`;
    }
    // yt3.ggpht.com / yt3.googleusercontent.com（同じ画像を返すミラーホスト）:
    // pathname は "/ytc/xxx" 形式のこともあれば、プレフィックス無しでハッシュが
    // 直接来ることもあり一定しない。back.js の "/yt3/*" ルートは先頭の "/yt3" だけ
    // 剥がしてそのまま yt3.ggpht.com に転送するので、pathname の中身によらず
    // 常に "/wkt/back/yt3" を付ければ元のパスを完全に復元できる
    // （"/ytc/" を含むパスでも二重にはならない）。
    if (u.hostname === 'yt3.ggpht.com' || u.hostname.endsWith('.googleusercontent.com')) {
      return `/wkt/back/yt3${u.pathname}${u.search}`;
    }
  } catch (err) {
    // 相対URLや不正なURLの場合はそのまま返す
  }
  return url;
}

// LockupView の content_image（ThumbnailView / CollectionThumbnailView）から
// サムネイルURLを取り出す。CollectionThumbnailView（アルバム等の重ね表示）は
// primary_thumbnail の下にネストされ、image はいずれも Thumbnail の配列。
function extractLockupThumb(contentImage) {
  if (!contentImage) return '';
  const tv = contentImage.primary_thumbnail || contentImage;
  const images = tv?.image;
  if (Array.isArray(images) && images.length > 0) {
    return images[0]?.url || '';
  }
  return '';
}

// LockupView が content_type: 'CHANNEL' のとき、アバター画像は content_image ではなく
// metadata.image（DecoratedAvatarView か AvatarStackView）側に入っている。
// ここを見ずに content_image だけ見ていると、チャンネル推薦カードのサムネが
// 空になって壊れて見える（他の itemType と違い content_image 自体が使われないため）。
function extractLockupAvatar(metadataImage) {
  if (!metadataImage) return '';
  // DecoratedAvatarView: { avatar: { image: [Thumbnail, ...] } }
  const avatarImages = metadataImage.avatar?.image;
  if (Array.isArray(avatarImages) && avatarImages.length > 0) {
    return avatarImages[0]?.url || '';
  }
  // AvatarStackView: { avatars: [{ image: [Thumbnail, ...] }, ...] }
  if (Array.isArray(metadataImage.avatars) && metadataImage.avatars.length > 0) {
    const images = metadataImage.avatars[0]?.image;
    if (Array.isArray(images) && images.length > 0) {
      return images[0]?.url || '';
    }
  }
  return '';
}

// ---- YouTube から直接取れないときの予備 (server/yt-backup.js) ----
// 直接の取得を待つ最大時間。超えたら予備を先に試す(直接の結果は、予備も取れなかったときに使う)
const DIRECT_WAIT_MS = Number(process.env.YT_DIRECT_WAIT_MS) || 6000;

// direct が失敗・中身が空(ok が false)・時間切れのときは fallback を使う
async function withBackup(label, direct, ok, fallback) {
  const first = Promise.resolve().then(direct);
  first.catch(() => {}); // 下で受け取るまでの間に失敗しても、未処理の失敗にしない
  let timer, why = '中身が空';
  try {
    const slow = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('返事が遅い')), DIRECT_WAIT_MS); });
    const result = await Promise.race([first, slow]);
    if (ok(result)) return result;
  } catch (error) {
    why = error.message;
  } finally {
    clearTimeout(timer);
  }
  console.error(`⚠️ ${label}: YouTube から直接取れないので、予備を使います (${why})`);
  try {
    const result = await fallback();
    if (result) return result;
  } catch (error) {
    console.error(`⚠️ ${label}: 予備でも取れません (${error.message})`);
  }
  return first;
}

// ここでエラーを握りつぶして undefined を返すと、呼び出し元が
// Info.primary_info などを読んで分かりにくいエラーになるので、そのまま投げる
// (呼び出し元は全て try/catch で囲われている)
async function infoDirect(id) {
  const yt = await getClient();
  return await yt.getInfo(id);
}

function infoGet(id) {
  return withBackup(`動画情報 (${id})`, () => infoDirect(id), (info) => info?.primary_info?.title, () => backup.info(id));
}

// 再生リストは、従来の Playlist ではなく新形式(LockupView)で返ってくることがある(検索結果・関連動画)。
// 画面は従来形式の Playlist を前提に作られているため、ここで従来形式に直す。
// (実データ: 1行目 ["チャンネル名","プレイリスト"]、バッジ "2,580 本の動画"、遷移先の videoId = 先頭の動画)
function toSearchResult(item) {
  // 新形式(LockupView)の動画: 従来の動画と同じ形に直さないと、画面(type が Video で終わるものだけ表示)に出ない
  if (item?.type === 'LockupView' && item.content_type === 'VIDEO') return lockupVideoToClassic(item) || item;
  if (item?.type !== 'LockupView' || item.content_type !== 'PLAYLIST' || !item.content_id) return item;

  const rows = item.metadata?.metadata?.metadata_rows || [];
  const ci = item.content_image;
  const badgeTexts = [...(ci?.overlays || []), ...(ci?.primary_thumbnail?.overlays || [])]
    .flatMap(o => (o?.badges || []).map(b => b?.text).filter(Boolean));
  const count = badgeTexts.map(t => (String(t).match(/[\d,]+/) || [])[0]).find(Boolean) || '';

  return {
    type: 'Playlist',
    id: item.content_id,
    title: { text: item.metadata?.title?.text || '' },
    author: {
      id: item.metadata?.image?.renderer_context?.command_context?.on_tap?.payload?.browseId || '',
      name: rows[0]?.metadata_parts?.[0]?.text?.text || ''
    },
    endpoint: { payload: { videoId: item.renderer_context?.command_context?.on_tap?.payload?.videoId || '' } },
    first_videos: [],
    video_count: { text: count }
  };
}

// 新形式(LockupView)の動画を、画面が使う従来の動画(CompactVideo)と同じ形に直す。
// 関連動画と検索結果の両方で使う。動画IDが取れないときは null。
function lockupVideoToClassic(item) {
  // チャンネル名・視聴回数・投稿日時は、並び順ではなく中身で見分ける(コラボ動画は行の並びが違う)
  const meta = parseLockupMeta(item);
  const channelName = meta.channelName;
  const publishedText = meta.published;
  const viewCountText = withViewsUnit(meta.views);
  const videoId = item.content_id
    || item.renderer_context?.command_context?.on_tap?.payload?.videoId
    || null;

  if (!videoId) return null;

  const channelId = item.metadata?.image?.renderer_context?.command_context?.on_tap?.payload?.browseId || '';
  const channelThumbUrl = item.metadata?.image?.avatar?.image?.[0]?.url || '';

  // 動画の長さ: youtubei.js 18.2 以降の LockupView#duration を先に使い、取れなければ自前で探す
  let durationText = '';
  try { durationText = item.duration?.text || ''; } catch (_) {}
  if (!durationText) {
    for (const overlay of (item.content_image?.overlays || [])) {
      for (const badge of (overlay.badges || [])) {
        if (badge.text && /^\d/.test(badge.text)) {
          durationText = badge.text;
          break;
        }
      }
      if (durationText) break;
    }
  }

  return {
    type: 'CompactVideo',
    id: videoId,
    title: { text: item.metadata?.title?.text || '' },
    author: {
      id: channelId,
      name: channelName,
      thumbnails: channelThumbUrl ? [{ url: channelThumbUrl }] : []
    },
    duration: durationText ? { text: durationText } : null,
    view_count: { text: viewCountText },
    published: publishedText ? { text: publishedText } : null,
    ...(lockupIsLive(item) ? { isLive: true } : {})
  };
}

// 従来形式の動画がライブ配信中なら、画面が使う isLive の印を付ける
function markClassicLive(item) {
  if (item && /Video$/.test(item.type || '') && classicIsLive(item)) item.isLive = true;
  return item;
}

// 検索結果の最大ページ数(p=9999 のような指定で、取得を延々と繰り返さないための上限)
const MAX_SEARCH_PAGES = 10;

// ---- 検索フィルタ ----
// 画面から渡される値は、この許可リストにある値だけを通す(それ以外は無視して「指定なし」にする)。
//   type      : すべて / 動画 / チャンネル / 再生リスト / ライブ(= 動画 + ライブの絞り込み)
//   date      : アップロード日 (hour=1時間以内, today=今日, week=今週, month=今月, year=今年)
//   duration  : 長さ (short=4分未満, medium=4〜20分, long=20分以上)
//   sort      : 並び順 (relevance=関連度, upload_date=新しい順, view_count=視聴回数, rating=評価)
const SEARCH_FILTER_VALUES = {
  type: ['video', 'channel', 'playlist', 'live'],
  date: ['hour', 'today', 'week', 'month', 'year'],
  duration: ['short', 'medium', 'long'],
  sort: ['upload_date', 'view_count', 'rating']
};

// 許可された値だけを残した { type, date, duration, sort } を返す。指定なし(既定値)の項目は含めない
function sanitizeSearchFilters(input) {
  const out = {};
  const src = input && typeof input === 'object' ? input : {};
  for (const key of Object.keys(SEARCH_FILTER_VALUES)) {
    const v = src[key];
    if (typeof v === 'string' && SEARCH_FILTER_VALUES[key].includes(v)) out[key] = v;
  }
  return out;
}

// youtubei.js の検索フィルタの形に直す
function toYoutubeiSearchFilters(filters) {
  const f = sanitizeSearchFilters(filters);
  const o = { type: !f.type ? 'all' : f.type === 'live' ? 'video' : f.type };
  if (f.type === 'live') o.features = ['live'];
  if (f.date) o.upload_date = f.date;
  if (f.duration) o.duration = f.duration;
  if (f.sort) o.sort_by = f.sort;
  return o;
}

// ---- 「もっと読み込む」の続き ----
// 1ページ目を返すときに、「この続きから」を表す合言葉(token)を発行してメモリに置く。
// 画面は token を送るだけで、前の取得結果の続き(次の1ページ分)だけを受け取れる(毎回、最初から取り直さない)。
//   - token は推測できない乱数 (128bit)。有効期限 20分。メモリに置く数は上限つき(古いものから捨てる)
//   - 続きの深さにも上限がある(延々と取得し続けないため)
//   - すでに画面に出した動画・再生リスト・チャンネルは、サーバー側でも除く
const SEARCH_SESSION_TTL_MS = 20 * 60 * 1000;
const SEARCH_SESSION_MAX = 100;       // 1件ごとに検索結果のデータをメモリに持つので、多くしすぎない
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
  return withBackup('検索', () => searchDirect(q, page, filters), (r) => r?.results?.length > 0, () => backup.search(q, sanitizeSearchFilters(filters)));
}

async function searchDirect(q, page, filters) {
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
    console.error('検索に失敗:', error.message);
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

// ---- 字幕 ----
// 動画の字幕トラック一覧と、WebVTT 形式の字幕本文を返す。取得元は2つ:
//   1. YouTube 本体 (youtubei.js の captions → timedtext)
//   2. Invidious (1 が空・失敗のときの代替。YouTube が字幕本文の取得を制限すると、1 だけでは取れないことがある)
// どちらでも取れなければ、一覧は空 / 本文は 502 を返す。画面側は、字幕ボタンを出さないか、取得失敗を知らせるだけで、再生には影響しない。
const CAPTION_CACHE_MS = 10 * 60 * 1000;
const CAPTION_CACHE_MAX = 100;
const MAX_CAPTION_BYTES = 2 * 1024 * 1024;
const MAX_CAPTION_INSTANCES = 3; // 代替取得で試す Invidious の数 (多いと、待たされる時間が長くなる)
const captionCache = new Map(); // videoId -> { at, tracks }
const CAPTION_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

function captionError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// 言語コード・翻訳指定として許す形 (ja / en / pt-BR / zh-Hans など)
const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

// Invidious の字幕一覧: インスタンスごとに { instance, captions: [{ label, language_code }] }
async function invidiousCaptionList(id) {
  const axios = require('axios');
  const { safeAxiosOptions, assertPublicHttpUrl } = require('./safe-url.js');
  const { getInvidiousInstances } = require('./wakame.js');
  const instances = (await getInvidiousInstances().catch(() => [])).slice(0, MAX_CAPTION_INSTANCES * 2);
  let tried = 0;
  for (const instance of instances) {
    if (tried >= MAX_CAPTION_INSTANCES) break;
    try {
      const base = assertPublicHttpUrl(instance);
      if (base.protocol !== 'https:') continue;
      tried++;
      const r = await axios.get(`${base.origin}/api/v1/captions/${id}`, safeAxiosOptions({ timeout: 5000, maxRedirects: 0, maxContentLength: 256 * 1024, headers: { 'User-Agent': CAPTION_UA } }));
      const caps = (r.data && r.data.captions) || [];
      const list = caps
        .filter(c => c && typeof c.label === 'string' && LANG_RE.test(String(c.language_code || c.languageCode || '')))
        .map(c => ({ label: c.label.slice(0, 80), lang: String(c.language_code || c.languageCode) }));
      if (list.length) return { origin: base.origin, captions: list };
    } catch (e) { /* 次のインスタンスへ */ }
  }
  return null;
}

async function invidiousCaptionVtt(id, want, tlang) {
  const axios = require('axios');
  const { safeAxiosOptions } = require('./safe-url.js');
  const found = await invidiousCaptionList(id);
  if (!found) throw captionError('字幕を取得できませんでした', 502);
  const hit = found.captions.find(c => c.lang === want.lang && c.label === want.name)
    || found.captions.find(c => c.lang === want.lang)
    || (tlang ? found.captions[0] : null);
  if (!hit) throw captionError('字幕を取得できませんでした', 502);
  const q = new URLSearchParams({ label: hit.label });
  if (tlang && LANG_RE.test(tlang)) q.set('tlang', tlang);
  const r = await axios.get(`${found.origin}/api/v1/captions/${id}?${q}`, safeAxiosOptions({ timeout: 6000, maxRedirects: 0, maxContentLength: MAX_CAPTION_BYTES, responseType: 'text', transformResponse: x => x, headers: { 'User-Agent': CAPTION_UA } }));
  const text = typeof r.data === 'string' ? r.data : '';
  if (!text.trimStart().startsWith('WEBVTT')) throw captionError('字幕を取得できませんでした', 502);
  return text;
}

async function getCaptionTracks(id) {
  const hit = captionCache.get(id);
  if (hit && Date.now() - hit.at < CAPTION_CACHE_MS) return hit.tracks;

  let tracks = [];
  try {
    const info = await infoDirect(id);
    const raw = info?.captions?.caption_tracks || [];
    tracks = raw
      .filter(t => t && typeof t.base_url === 'string')
      .map((t, index) => ({
        index,
        lang: String(t.language_code || ''),
        name: String(t.name?.text ?? t.name ?? t.language_code ?? ''),
        auto: t.kind === 'asr',
        translatable: !!t.is_translatable,
        base_url: t.base_url
      }));
  } catch (e) { /* YouTube から一覧を取れなければ、代替(Invidious)を試す */ }

  if (tracks.length === 0) {
    try {
      const found = await invidiousCaptionList(id);
      if (found) {
        tracks = found.captions.map((c, index) => ({ index, lang: c.lang, name: c.label, auto: /auto-generated|自動/i.test(c.label), translatable: false }));
      }
    } catch (e) { /* 取れなければ「字幕なし」 */ }
  }

  captionCache.delete(id);
  captionCache.set(id, { at: Date.now(), tracks });
  while (captionCache.size > CAPTION_CACHE_MAX) captionCache.delete(captionCache.keys().next().value);
  return tracks;
}

// 画面に渡す一覧(取得元のURLは渡さない)
function publicCaptionTracks(tracks) {
  return tracks.map(({ index, lang, name, auto, translatable }) => ({ index, lang, name, auto, translatable }));
}

async function youtubeCaptionVtt(track, tlang) {
  const url = new URL(track.base_url);
  // 取得先は YouTube だけ
  if (url.protocol !== 'https:' || !/(^|\.)youtube\.com$/.test(url.hostname)) throw captionError('字幕の取得先が不正です', 502);
  url.searchParams.set('fmt', 'vtt');
  if (tlang) url.searchParams.set('tlang', tlang);

  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: { 'User-Agent': CAPTION_UA, 'Accept-Language': 'ja,en;q=0.8' }
  });
  if (!res.ok) throw captionError(`字幕の取得に失敗しました (HTTP ${res.status})`, 502);
  const text = await res.text();
  if (text.length > MAX_CAPTION_BYTES) throw captionError('字幕が大きすぎます', 502);
  if (!text.trimStart().startsWith('WEBVTT')) throw captionError('字幕を取得できませんでした', 502);
  return text;
}

async function getCaptionVtt(id, index, tlangRaw) {
  const tracks = await getCaptionTracks(id);
  const track = tracks[index];
  if (!track) throw captionError('字幕トラックが見つかりません', 404);
  const tlang = typeof tlangRaw === 'string' && LANG_RE.test(tlangRaw) ? tlangRaw : '';

  if (track.base_url) {
    try { return await youtubeCaptionVtt(track, tlang); } catch (e) { /* 代替を試す */ }
  }
  return await invidiousCaptionVtt(id, track, tlang);
}

async function getComments(id) {
  if (!id) return;
  const direct = async () => {
    try {
      const yt = await getClient();
      return await yt.getComments(id);
    } catch (error) {
      console.error(`コメントの取得に失敗 (${id}):`, error.message);
      return null;
    }
  };
  return withBackup(`コメント (${id})`, direct, (r) => r?.contents?.length > 0, () => backup.comments(id));
}

function getChannel(id) {
  return withBackup(`チャンネル (${id})`, () => channelDirect(id), (r) => r?.channel, () => backup.channel(id));
}

async function channelDirect(id) {
  try {
    const yt = await getClient();
    const channel = await yt.getChannel(id);
    const rawShelves = channel.shelves || [];
    // ホームタブのシェルフも各タブ取得と同じ正規化関数を通し、
    // itemType(video/playlist/short/channel) を統一しておく。
    // こうしないと LockupView のリリース/再生リストが動画カード扱いになり、
    // サムネ404や /wkt/watch/{id} への誤リンクが発生する。
    const shelves = rawShelves.map(shelf => {
      // 通常の棚は content.items、ショート棚(ReelShelf)は棚の直下の items に入っている
      const rawItems = shelf.content?.items || shelf.content?.playlists || shelf.items || [];
      const items = rawItems.map(i => normalizeChannelItem(i, 'home')).filter(Boolean);
      return { title: shelf.title, items };
    });
    return { channel, shelves };
  } catch (err) {
    console.error("channel取得失敗:", err);
    return null;
  }
}

// LockupView の metadata_rows から表示テキスト(視聴回数・投稿日など)を順に集める
function collectLockupTexts(item) {
  const texts = [];
  for (const row of (item.metadata?.metadata?.metadata_rows || [])) {
    for (const part of (row?.metadata_parts || [])) {
      const t = part?.text?.text;
      if (t) texts.push(String(t));
    }
    // metadata_parts が無い場合は行自体の text を試す
    if (row?.text?.text) texts.push(String(row.text.text));
  }
  return texts;
}

// ── LockupView の表示テキスト(チャンネル名・視聴回数・投稿日時)を、中身で見分ける ──
// 何行目・何番目かで決めつけると、コラボ動画で崩れる。実際の YouTube では行の並びが違う:
//   通常(一覧)        : [チャンネル名] / [視聴回数, 投稿日時]
//   チャンネルのタブ   : [視聴回数, 投稿日時]
//   コラボ(一覧)      : [チャンネル名, "、チャンネル名2"] / [視聴回数, 投稿日時]
//   コラボ(タブ)      : [チャンネル名, "、チャンネル名2", 視聴回数, 投稿日時]   ← 1行にまとまる
// 視聴回数は "103万" "794" のように、単位が付かないこともある。
const RE_VIEWS_TEXT = /^[\d,.]+\s*(?:万|億|千|[KMB])?\s*(?:回視聴|人が視聴中|人が視聴|人が待機中|views?|watching|waiting)?$/i;
const RE_DATE_TEXT  = /(?:秒|分|時間|日|週間|週|か月|ヶ月|年)\s*前$|\bago$|公開予定|配信済み|プレミア公開|Streamed|Premiered|Scheduled|^\d{4}\/\d{1,2}\/\d{1,2}/i;

function parseLockupMeta(item) {
  const names = [];
  let views = '', published = '';
  for (const t of collectLockupTexts(item)) {
    if (RE_VIEWS_TEXT.test(t))     views = t;       // 複数あれば後ろのものを採用
    else if (RE_DATE_TEXT.test(t)) published = t;
    else                           names.push(t);   // 残りはチャンネル名(コラボは複数に分かれる)
  }
  return { channelName: names.join(''), views, published };
}

// ── ライブ配信の判定 ──────────────────────────────────────────
// 新形式(LockupView)では、サムネイルの「動画の長さ」の位置に、配信中なら「ライブ」、
// 配信予定なら「配信予定」というバッジが付く(実データ)。ここでは配信中だけを判定する。
function lockupIsLive(item) {
  const ci = item.content_image;
  for (const overlay of [...(ci?.overlays || []), ...(ci?.primary_thumbnail?.overlays || [])]) {
    for (const badge of (overlay?.badges || [])) {
      if (/^(ライブ|LIVE)$/i.test(String(badge?.text || '').trim())) return true;
    }
  }
  // バッジが無いときの予備: 「1424 人が視聴中」は配信中の動画にだけ付く
  return collectLockupTexts(item).some(t => /人が視聴中|\bwatching\b/i.test(t));
}

// 従来形式の動画(Video / CompactVideo など)の判定。
// youtubei.js の is_live は、サムネイルの情報が無いと「ライブ」と答えてしまうため使わない。
function classicIsLive(v) {
  try {
    const byBadge = Array.from(v.badges || []).some(b =>
      b?.style === 'BADGE_STYLE_TYPE_LIVE_NOW' || /^(LIVE|ライブ)$/i.test(String(b?.label || '').trim()));
    if (byBadge) return true;
    return Array.from(v.thumbnail_overlays || []).some(o => o?.type === 'ThumbnailOverlayTimeStatus' && o.style === 'LIVE');
  } catch (_) {
    return false;
  }
}

// 視聴回数に単位が無いとき("103万" など)は「回視聴」を付ける。"1424 人が視聴中" はそのまま。
function withViewsUnit(text) {
  return text && !/視聴|views?|watching|待機/i.test(text) ? text + '回視聴' : text;
}

// youtubei.js v17 のチャンネルアイテムを統一フォーマットに正規化
function normalizeChannelItem(raw, tabName) {
  if (!raw) return null;

  // RichItem ラッパーを展開
  const item = (raw.type === 'RichItem' && raw.content) ? raw.content : raw;
  if (!item) return null;

  const type = item.type || '';

  // ── ShortsLockupView (ショート) ──────────────────────────
  if (type === 'ShortsLockupView') {
    // 遷移先(reelWatchEndpoint)の videoId を優先し、無ければ
    // entity_id("shorts-shelf-item-{videoId}")からプレフィックスを除去して使う
    const id = item.on_tap_endpoint?.payload?.videoId
            || (item.entity_id || '').replace(/^shorts-shelf-item-/, '');
    if (!id) return null;
    const om = item.overlay_metadata || {};
    const title = om.primary_text?.text
               || (item.accessibility_text || '').split(',')[0].trim()
               || '';
    const views = om.secondary_text?.text || '';
    return { itemType: 'short', id, title, views };
  }

  // ── ReelItem (旧形式のショート。ホームのショート棚で使われることがある) ──
  if (type === 'ReelItem') {
    if (!item.id) return null;
    return { itemType: 'short', id: item.id, title: item.title?.text || '', views: item.views?.text || '' };
  }

  // ── LockupView (動画/ライブ/リリース/再生リスト) ────────────
  if (type === 'LockupView') {
    const contentType = item.content_type || 'VIDEO';
    const id = item.content_id
            || (contentType === 'SHORT' ? item.renderer_context?.command_context?.on_tap?.payload?.videoId : '')
            || '';
    if (!id) return null;

    const title = item.metadata?.title?.text || '';

    // ショート: 下の「VIDEO 以外は再生リスト扱い」に落ちると /wkt/p/{id} へ飛んでしまうため、
    // ここで先に short として返す(遷移先は通常の動画ページ /wkt/watch/{id})。
    if (contentType === 'SHORT') {
      const views = withViewsUnit(parseLockupMeta(item).views);
      return { itemType: 'short', id, title, views };
    }

    // チャンネルの推薦カード（アバターは content_image ではなく metadata.image 側）
    if (contentType === 'CHANNEL') {
      const thumb = extractLockupAvatar(item.metadata?.image) || extractLockupThumb(item.content_image);
      return { itemType: 'channel', id, title, thumbnail: toProxyThumb(thumb) };
    }

    // PLAYLIST はもちろん、リリース（アルバム/シングル等）は content_type が
    // 'PLAYLIST' 以外（'ALBUM' など）になることがあるため、動画・ライブ・
    // チャンネル以外（content_type !== 'VIDEO'）はまとめて再生リスト系カードにする。
    // これをしないと動画カード扱いになり、リリース/再生リストIDを動画IDとして
    // /wkt/back/vi/{id}/mqdefault.jpg を組み立てて404になったり、
    // /wkt/watch/{id} に誤ってリンクしてしまう。
    if (contentType !== 'VIDEO' || tabName === 'releases' || tabName === 'playlists') {
      const thumb = extractLockupThumb(item.content_image);
      return { itemType: 'playlist', id, title, count: '', thumbnail: toProxyThumb(thumb) };
    }

    // 動画時間 → content_image.overlays のバッジから取得
    let duration = '';
    for (const overlay of (item.content_image?.overlays || [])) {
      for (const badge of (overlay.badges || [])) {
        if (badge.text && /^\d/.test(badge.text)) { duration = badge.text; break; }
      }
      if (duration) break;
    }

    // 視聴回数・投稿日時 → 並び順ではなく中身で見分ける(コラボ動画はチャンネル名が混ざる)
    const meta = parseLockupMeta(item);

    const itemType = tabName === 'shorts' ? 'short' : 'video';
    return { itemType, id, title, duration, views: withViewsUnit(meta.views), published: meta.published,
             ...(lockupIsLive(item) ? { isLive: true } : {}) };
  }

  // ── 旧形式動画 (GridVideo / CompactVideo / Video) ──────────
  if (type.endsWith('Video') || type === 'Video') {
    const id = item.id || item.video_id || '';
    if (!id) return null;
    return {
      itemType: tabName === 'shorts' ? 'short' : 'video',
      id,
      title:     item.title?.text || (typeof item.title === 'string' ? item.title : '') || '',
      duration:  item.duration?.text || (typeof item.duration === 'string' ? item.duration : '') || '',
      views:     item.view_count?.text || '',
      published: item.published?.text || (typeof item.published === 'string' ? item.published : '') || '',
      ...(classicIsLive(item) ? { isLive: true } : {})
    };
  }

  // ── 旧形式チャンネル ────────────────────────────────────
  if (type.endsWith('Channel')) {
    const id = item.author?.id || item.id || '';
    if (!id) return null;
    return {
      itemType: 'channel',
      id,
      title: item.author?.name || '',
      thumbnail: toProxyThumb(item.author?.thumbnails?.[0]?.url || ''),
      description: item.description_snippet?.text || '',
      subscribers: item.subscriber_count?.text || item.subscribers?.text || '',
      videos: item.videos?.text || item.video_count?.text || ''
    };
  }

  // ── 再生リスト (GridPlaylist など) ────────────────────────
  if (type.includes('Playlist') || tabName === 'playlists') {
    const id = item.id || item.content_id || '';
    if (!id) return null;
    return {
      itemType:  'playlist',
      id,
      title:     item.title?.text || (typeof item.title === 'string' ? item.title : '') || '',
      count:     item.video_count?.text || '',
      thumbnail: toProxyThumb(item.thumbnails?.[0]?.url || '')
    };
  }

  return null;
}

// チャンネルの各タブを取得（AJAX用）
function getChannelTab(id, tab, sort) {
  return withBackup(`チャンネルのタブ (${id} ${tab})`, () => channelTabDirect(id, tab, sort), (r) => r?.items?.length > 0 || r?.noTab, () => backup.channelTab(id, tab, sort));
}

async function channelTabDirect(id, tab, sort) {
  const yt = await getClient();
  const ch = await yt.getChannel(id);
  let t = null;
  let noTab = false;
  let rawContents = [];

  try {
    switch (tab) {
      case 'videos':
        t = await ch.getVideos();
        // ソートフィルターが使える場合だけ適用
        if (sort === 'popular' || sort === 'oldest') {
          const filters = t.filters || [];
          if (filters.length > 0) {
            const target = sort === 'popular' ? /popular|人気/i : /oldest|古い/i;
            const f = filters.find(fi =>
              target.test(typeof fi === 'string' ? fi : (fi?.label || fi?.title || ''))
            );
            if (f) {
              try { t = await t.applyFilter(f); } catch (_) {}
            }
          }
        }
        break;
      case 'shorts':
        t = await ch.getShorts();
        break;
      case 'live':
        t = await ch.getLiveStreams();
        break;
      case 'releases':
        if (typeof ch.getReleases === 'function') t = await ch.getReleases();
        break;
      case 'playlists':
        t = await ch.getPlaylists();
        break;
    }

    if (t) {
      const content = t.current_tab?.content;
      if (content?.type === 'SectionList') {
        // 再生リストタブ: SectionList -> ItemSection -> Grid -> items
        for (const section of (content.contents || [])) {
          for (const inner of (section.contents || [])) {
            if (inner?.type === 'Grid') {
              rawContents.push(...(inner.items || []));
            } else if (inner) {
              rawContents.push(inner);
            }
          }
        }
      } else {
        rawContents = content?.contents || content?.items
                   || t.videos || t.items || t.playlists || [];
      }
    }
  } catch (err) {
    console.error(`Tab "${tab}" 取得失敗:`, err.message);
    // そのタブが無いチャンネルは、失敗ではない(「コンテンツがありません」)。それ以外は、予備へ回すために投げる
    if (!/^Tab .* not found/.test(err.message)) throw err;
    noTab = true;
  }

  const items = rawContents.map(i => normalizeChannelItem(i, tab)).filter(Boolean);
  return noTab ? { items, tab, sort, noTab } : { items, tab, sort };
}

// watch_next_feed を正規化する共通関数
// CompactAutoplay を展開し、LockupView を CompactVideo 互換形式(再生リストは Playlist 形式)に変換する
function normalizeWatchNextFeed(rawFeed) {
  const feed = Array.isArray(rawFeed) ? rawFeed : [];

  const expanded = [];
  for (const item of feed) {
    if (!item || !item.type) continue;
    if (item.type === 'CompactAutoplay' && Array.isArray(item.videos)) {
      for (const inner of item.videos) {
        if (inner && inner.type) expanded.push(inner);
      }
    } else {
      expanded.push(item);
    }
  }

  return expanded.map(item => {
    if (!item || !item.type) return null;
    if (item.type !== 'LockupView') {
      if (classicIsLive(item)) item.isLive = true;
      return item;
    }

    // 再生リスト: 従来の Playlist と同じ形に直して、画面に出す。
    // ミックス("RD…")は /wkt/p/ で開けないので出さない。
    if (item.content_type === 'PLAYLIST') {
      if (/^RD/.test(item.content_id || '')) return null;
      const playlist = toSearchResult(item);
      return playlist && playlist.type === 'Playlist' ? playlist : null;
    }

    return item.content_type === 'VIDEO' ? lockupVideoToClassic(item) : null;
  }).filter(Boolean);
}

// コラボ動画を含む全チャンネルを channels 配列として抽出する
function extractChannels(Info) {
  const owner = Info.secondary_info?.owner;
  const author = owner?.author;

  // コラボ動画は投稿者の id が無い。以前は 'N/A' のときだけ調べていたが、
  // 実際の YouTube ではコラボ動画の id が空で返ってくるため、空の場合も調べる。
  if (!author?.id || author.id === 'N/A') {
    // "チャンネル名 • 登録者数" の形から登録者数だけを取り出す
    const pickSubsc = (text) => text.includes('•')
      ? text.split('•').slice(1).join('•').replace(/[\u200e\u200f\u2068\u2069]/g, '').trim()
      : '';

    // 0) youtubei.js が用意している Author#collaborators(使えれば一番簡単)
    try {
      const channels = Array.from(author?.collaborators || []).map(item => {
        const id   = item.renderer_context?.command_context?.on_tap?.payload?.browseId || '';
        const name = item.title?.text || '';
        if (!id || !name) return null;
        return {
          id,
          name,
          icon: item.leading_accessory?.image?.[0]?.url || '',
          subsc: pickSubsc(item.subtitle?.text || '')
        };
      }).filter(Boolean);
      if (channels.length > 0) return channels;
    } catch (_) {}

    // 共同投稿者の一覧が入っている「遷移先」の候補。YouTube や youtubei.js の版によって
    // 置き場所が違う(実データでは author.endpoint が空だった)ため、全部調べる:
    //   author.endpoint(以前の場所) / owner.endpoint / owner.avatar_stack のタップ先(コラボ動画で使われる)
    const endpoints = [
      author?.endpoint,
      owner?.endpoint,
      owner?.avatar_stack?.renderer_context?.command_context?.on_tap
    ].filter(Boolean);

    for (const ep of endpoints) {
      // (a) youtubei.js が解析済みの一覧(ListItemView)
      try {
        const channels = Array.from(ep.command?.inline_content?.custom_content?.items || []).map(item => {
          const id = item.renderer_context?.command_context?.on_tap?.payload?.browseId
                  || item.title?.runs?.[0]?.endpoint?.payload?.browseId
                  || item.title?.endpoint?.payload?.browseId
                  || '';
          const name = item.title?.text || '';
          if (!id || !name) return null;
          return {
            id,
            name,
            icon: item.leading_accessory?.image?.[0]?.url || '',
            subsc: pickSubsc(item.subtitle?.text || '')
          };
        }).filter(Boolean);
        if (channels.length > 0) return channels;
      } catch (_) {}

      // (b) 生のペイロードをたどる(解析済みの一覧が使えない場合)
      try {
        const listItems = ep.payload
          ?.panelLoadingStrategy?.inlineContent?.dialogViewModel
          ?.customContent?.listViewModel?.listItems;

        if (Array.isArray(listItems) && listItems.length > 0) {
          const channels = listItems.map(item => {
            const lvm = item?.listItemViewModel;
            if (!lvm) return null;

            const name = lvm.title?.content || '';
            const id   = lvm.title?.commandRuns?.[0]?.onTap?.innertubeCommand
                           ?.browseEndpoint?.browseId
                      || lvm.rendererContext?.commandContext?.onTap?.innertubeCommand
                           ?.browseEndpoint?.browseId
                      || '';
            const icon = lvm.leadingAccessory?.avatarViewModel?.image?.sources?.[0]?.url || '';
            const subsc = pickSubsc(lvm.subtitle?.content || '');

            if (!id || !name) return null;
            return { id, name, icon, subsc };
          }).filter(Boolean);

          if (channels.length > 0) return channels;
        }
      } catch (_) {}
    }
  }

  const primary = {
    id:    owner?.author?.id    || '',
    name:  owner?.author?.name  || '',
    icon:  owner?.author?.thumbnails?.[0]?.url || '',
    subsc: owner?.subscriber_count?.text || ''
  };
  return [primary];
}

// 再生リストの1件を共通形式に変換する(動画以外・未対応の形式は null)
function toPlaylistEntry(item) {
  if (!item) return null;
  const type = item.type || '';

  // 新形式(LockupView)
  if (type === 'LockupView') {
    const ct = item.content_type;
    if (ct !== 'VIDEO' && ct !== 'SHORT') return null;
    const videoId = item.content_id
                 || item.renderer_context?.command_context?.on_tap?.payload?.videoId
                 || '';
    if (!videoId) return null;
    const title = item.metadata?.title?.text || '';

    // ショートは行の並びが違うので、視聴回数だけ拾う
    if (ct === 'SHORT') {
      const views = withViewsUnit(parseLockupMeta(item).views);
      return { id: videoId, title, duration: '', views, published: '', channelName: '', channelId: '' };
    }

    // 再生時間 → content_image.overlays のバッジ
    let duration = '';
    for (const overlay of (item.content_image?.overlays || [])) {
      for (const badge of (overlay.badges || [])) {
        if (badge.text && /^\d/.test(badge.text)) { duration = badge.text; break; }
      }
      if (duration) break;
    }

    // チャンネル名・視聴回数・投稿日時は、並び順ではなく中身で見分ける(コラボ動画は行の並びが違う)
    const meta = parseLockupMeta(item);

    // チャンネルID → metadata.image の renderer_context
    const channelId = item.metadata?.image?.renderer_context
      ?.command_context?.on_tap?.payload?.browseId || '';

    return { id: videoId, title, duration, views: withViewsUnit(meta.views), published: meta.published, channelName: meta.channelName, channelId,
             ...(lockupIsLive(item) ? { isLive: true } : {}) };
  }

  // 旧形式
  if (type === 'PlaylistVideo') {
    if (!item.id) return null;
    const authorId = item.author?.id;
    return {
      id: item.id,
      title: item.title?.text || '',
      duration: item.duration?.text || '',
      views: '',
      published: '',
      channelName: item.author?.name || '',
      channelId: (authorId && authorId !== 'N/A') ? authorId : ''
    };
  }

  // ショート(「人気のショート動画」などの再生リスト)
  // 注意: この形式の entity_id は動画IDではなくハッシュ値なので、遷移先の videoId を使う
  if (type === 'ShortsLockupView') {
    const videoId = item.on_tap_endpoint?.payload?.videoId || '';
    if (!videoId) return null;
    return {
      id: videoId,
      title: item.overlay_metadata?.primary_text?.text
          || (item.accessibility_text || '').split(',')[0].trim(),
      duration: '',
      views: item.overlay_metadata?.secondary_text?.text || '',
      published: '', channelName: '', channelId: ''
    };
  }

  return null;
}

function getPlaylist(id) {
  return withBackup(`再生リスト (${id})`, () => playlistDirect(id), (r) => r?.items?.length > 0, () => backup.playlist(id));
}

async function playlistDirect(id) {
  try {
    const yt = await getClient();
    const pl = await yt.getPlaylist(id);

    // 取り出し方を2通り試し、どちらかで取れなくてももう一方で補う:
    //  1) page_contents を直接たどる(従来の方法。ショートの再生リストでは空になる)
    //  2) youtubei.js が用意している pl.items(LockupView / PlaylistVideo / ショート)
    const candidates = [];
    for (const section of (pl.page_contents?.contents || [])) {
      for (const inner of (section.contents || [])) candidates.push(inner);
    }
    try {
      for (const it of Array.from(pl.items || [])) candidates.push(it);
    } catch (e) {
      // pl.items が使えない場合は 1) だけで続行
    }

    const seen = new Set();
    const items = [];
    for (const c of candidates) {
      const entry = toPlaylistEntry(c);
      if (!entry || seen.has(entry.id)) continue;
      seen.add(entry.id);
      items.push({ ...entry, index: items.length + 1 });
    }

    return { info: pl.info, items, has_continuation: pl.has_continuation };
  } catch (err) {
    console.error('playlist取得失敗:', err);
    return null;
  }
}

// ---- ショート (server/shorts.js が使う) ----
const SHORT_MAX_SEC = 180;

// このショートの次に YouTube が出す並びの動画ID。取れなければ [](呼び出し側は検索に切り替える)
async function getReelIds(id) {
  let timer;
  try {
    const slow = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('返事が遅い')), DIRECT_WAIT_MS); });
    const info = await Promise.race([getClient().then((yt) => yt.getShortsVideoInfo(id)), slow]);
    return (info?.watch_next_feed || []).map((e) => e?.payload?.videoId).filter((v) => /^[\w-]{11}$/.test(v || ''));
  } catch (error) {
    console.error(`ショートの続きの取得に失敗 (${id}):`, error.message);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

// 検索結果(棚の中も)から、ショートだけを { id, title } で取り出す
function collectShorts(nodes, out = [], depth = 0) {
  for (const n of Array.from(nodes || [])) {
    if (!n || depth > 4) continue;
    if (n.type === 'ShortsLockupView') {
      const id = n.on_tap_endpoint?.payload?.videoId || String(n.entity_id || '').replace(/^shorts-shelf-item-/, '');
      out.push({ id, title: String(n.overlay_metadata?.primary_text || '') });
    } else if (n.type === 'ReelItem' || (n.type === 'Video' && n.duration?.seconds > 0 && n.duration.seconds <= SHORT_MAX_SEC)) {
      out.push({ id: n.id || n.video_id, title: String(n.title || '') });
    } else {
      collectShorts(n.items || n.contents || n.content?.items, out, depth + 1);
    }
  }
  return out.filter((v) => /^[\w-]{11}$/.test(v.id || ''));
}

async function searchShorts(q) {
  const direct = async () => {
    const yt = await getClient();
    return collectShorts((await yt.search(q, { type: 'shorts' }))?.results);
  };
  try {
    return await withBackup('ショートの検索', direct, (list) => list.length > 0, () => backup.shorts(q));
  } catch (error) {
    console.error('ショートの検索に失敗:', error.message);
    return [];
  }
}

module.exports = {
  getReelIds,
  searchShorts,
  infoGet,
  setClient,
  getClient,
  initWaitMs: INIT_WAIT_MS,
  search,
  searchMore,
  __searchSessions: searchSessions, // テスト用
  sanitizeSearchFilters,
  toYoutubeiSearchFilters,
  getCaptionTracks,
  publicCaptionTracks,
  getCaptionVtt,
  __captionCache: captionCache, // テスト用
  getComments,
  getChannel,
  getChannelTab,
  getPlaylist,
  normalizeWatchNextFeed,
  extractChannels
};
