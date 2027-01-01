const wrap = require("../../server/async-handler.js");
const { fullDescription, descriptionToHtml } = require('../../server/description.js');
const express = require("express");
const router = express.Router();
const serverYt = require("../../server/youtube.js");
const wakamess = require("../../server/wakame.js");
const axios = require("axios");
const { isVideoId } = require("../../server/safe-id.js");
const playbackPrefs = require("../../server/playback-prefs.js");
const videoInfoSource = require("../../server/video-info.js");

const user_agent = process.env.USER_AGENT || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.198 Safari/537.36";

// サーバーリスト (表示用等のベース設定)
const serverUrls = ['invidious', 'acethinker', 'freemake', 'siawaseok', 'rapidapi', 'min-tube2-api'];

// ▼▼▼ メモリキャッシュを確認する専用の順番 ▼▼▼
const memoryCacheCheckOrder = ['siawaseok', 'freemake', 'rapidapi', 'invidious', 'acethinker', 'min-tube2-api'];

// ▼▼▼ APIごとのキャッシュ生存期間 (秒) ▼▼▼
const apiTtlSettings = {
    'invidious': 21540, // 5時間59分
    'acethinker': 21540, // 5時間59分
    'freemake': 600, // 10分
    'siawaseok': 600, // 10分
    'rapidapi': 600, // 10分
    'min-tube2-api': 21540 // 5時間59分
};

// 指定したAPIのTTL(ミリ秒)を返す関数。設定になければデフォルトで600秒(10分)
function getTtlMs(apiName) {
    const seconds = apiTtlSettings[apiName] || 600;
    return seconds * 1000;
}

// 指定したAPIのTTL(秒)を返す関数（Cache-Controlヘッダー用）
function getTtlSec(apiName) {
    return apiTtlSettings[apiName] || 600;
}

// ▼▼▼ メモリキャッシュ & 同時リクエスト防止用変数 ▼▼▼
const videoCache = new Map();      // 取得済みのデータを保存するマップ
const activeRequests = new Map();  // 現在取得中の「処理(Promise)」を保存するマップ
// メモリを使い切らないよう、保存する件数に上限を設ける (超えたら古いものから削除)
const VIDEO_CACHE_MAX = 300;

function saveVideoCache(key, value) {
    videoCache.delete(key); // 入れ直して「新しい順」を保つ
    videoCache.set(key, value);
    while (videoCache.size > VIDEO_CACHE_MAX) {
        videoCache.delete(videoCache.keys().next().value);
    }
}

// ログインが必要なページを CDN (共有キャッシュ) に載せないよう private にする。
// ブラウザのキャッシュだけ、最大10分。
function cacheControlFor(ttlSec) {
    return `private, max-age=${Math.min(ttlSec, 600)}`;
}

// 通常のメモリキャッシュ検索ロジックを関数化
//   order: API指定がないときに確認する順番 (利用者が優先順位を決めていればそれ、なければ memoryCacheCheckOrder)
function getNormalMemoryCache(videoId, selectedApi, order = memoryCacheCheckOrder) {
    if (selectedApi) {
        // API指定がある場合は、そのAPIのキャッシュだけを確認
        const key = `${videoId}_${selectedApi}`;
        const data = videoCache.get(key);
        if (data && (Date.now() - data.timestamp < getTtlMs(selectedApi))) {
            return { data, api: selectedApi, key };
        }
    } else {
        // API指定がない場合、memoryCacheCheckOrderから順番にメモリキャッシュを確認する
        for (const api of order) {
            const key = `${videoId}_${api}`;
            const data = videoCache.get(key);
            if (data && (Date.now() - data.timestamp < getTtlMs(api))) {
                return { data, api, key };
            }
        }
    }
    return null;
}

router.get('/:id', wrap(async (req, res) => {
    const videoId = req.params.id;

    // 動画IDの確認は、リダイレクトより先に行う (不正な値を別ページへ引き渡さない)
    if (!isVideoId(videoId)) {
        return res.status(400).send('videoIDが正しくありません');
    }

    // cookie-parser が解析済み。不正な Cookie (%など) でも例外にならない
    const wakames = (req.cookies || {}).playbackMode;

    if (wakames == "edu") return res.redirect(`/wkt/yt/edu/${videoId}`);
    if (wakames == "nocookie") return res.redirect(`/wkt/yt/nocookie/${videoId}`);

    // 「通常」再生の設定 (最初に試すサーバーの優先順位・画質)。Cookie に無ければ、これまでどおり invidious から
    const prefs = playbackPrefs.fromRequest(req);
    const defaultApi = prefs.order[0];
    const cacheOrder = prefs.custom ? prefs.order : memoryCacheCheckOrder;

    // ?server= は既知のサーバー名だけを受け付ける (任意の文字列がキャッシュのキーになるのを防ぐ)
    const selectedApi = serverUrls.includes(req.query.server) ? req.query.server : undefined;
    const isTrend = req.query.trend !== undefined; // URLに ?trend パラメータが存在するか
    
    let cachedData = null;
    let hitCacheKey = null;
    let hitApiName = null; // ヒットしたAPIの名前を記憶しておく（CDNのCache-Control設定用）

    // 1. メモリキャッシュの確認 (trend時はリモートキャッシュを優先するためここではスキップ)
    if (!isTrend) {
        const cacheResult = getNormalMemoryCache(videoId, selectedApi, cacheOrder);
        if (cacheResult) {
            cachedData = cacheResult.data;
            hitApiName = cacheResult.api;
            hitCacheKey = cacheResult.key;
        }
    }

    // キャッシュが見つかった場合は即座に返す
    if (cachedData) {
        console.log(`🚀 メモリキャッシュヒット (外部通信スキップ): ${hitCacheKey}`);
        const ttlSec = getTtlSec(hitApiName);
        res.setHeader('Cache-Control', cacheControlFor(ttlSec));

        // ★ 保存されているデータをコピーし、サーバー指定の有無でメッセージを出し分ける
        const finalRenderData = { ...cachedData.renderData };
        if (selectedApi) {
            finalRenderData.fallbackMessage = null; // サーバー指定時は出さない
        } else {
            finalRenderData.fallbackMessage = `キャッシュを確認したため、自動的に「${hitApiName}」を使用しました。`;
        }
        
        return renderWatch(res, finalRenderData, prefs);
    }

    // 2. 他のリクエストが現在データを取得中なら、APIを叩かずにその完了を待つ (F5連打対策)
    // 待機用のキー。指定があればそのAPI名で、なければ auto で待機グループを作る
    // (指定がないときは、最初に試すサーバーが人によって違うので、それも待機グループの区別に入れる)
    const requestKey = selectedApi ? `${videoId}_${selectedApi}` : `${videoId}_auto_${defaultApi}`;

    if (activeRequests.has(requestKey)) {
        console.log(`⏳ 同時リクエスト発生: 代表リクエストの取得完了を待機中... (${requestKey})`);
        try {
            // 先行リクエストが解決されるのをここで待つ
            const { renderData, usedApi } = await activeRequests.get(requestKey);
            const ttlSec = getTtlSec(usedApi);
            res.setHeader('Cache-Control', cacheControlFor(ttlSec));

            // ★ 同時待機していたリクエストにも、サーバー指定の有無でメッセージを出し分ける
            const finalRenderData = { ...renderData };
            if (selectedApi) {
                finalRenderData.fallbackMessage = null; // サーバー指定時は出さない
            } else {
                finalRenderData.fallbackMessage = `キャッシュを確認したため、自動的に「${usedApi}」を使用しました。`;
            }
            
            return renderWatch(res, finalRenderData, prefs);
        } catch (error) {
            // 先行リクエストが失敗した場合はこちらもエラー画面を返す
            return renderError(res, videoId, selectedApi || defaultApi, error, prefs);
        }
    }

    // 3. 自分自身が最初のリクエストなら、取得処理（Promise）を作成して代表になる
    const fetchPromise = (async () => {
        let baseUrl = selectedApi || defaultApi; 
        let apiToUse = selectedApi || defaultApi; 
        let fallbackMessage = null; 
        let cacheSource = selectedApi ? `${selectedApi} (明示指定)` : `${defaultApi} (デフォルト)`;

        // ▼▼▼ 特定条件下での自動キャッシュ検索ロジック ▼▼▼
        if (isTrend) {
            const reqOptions = { timeout: 5000, headers: { "User-Agent": user_agent } };
            // リモートキャッシュを取りに行く
            const [siaRes] = await Promise.allSettled([
                axios.get('https://siatube.com/api/stream/dashboard/status', reqOptions)
            ]);
            
            const siaItems = siaRes.status === 'fulfilled' ? siaRes.value.data?.cache?.items : null;
            const isSiaCached = Array.isArray(siaItems) && siaItems.some(item => item.videoid === videoId);
            
            let remoteHitApi = null;

            // ヒットしたAPIの判定
            if (isSiaCached) {
                remoteHitApi = 'siawaseok';
            }

            if (remoteHitApi) {
                // いずれかのリモートキャッシュがヒットした場合
                apiToUse = remoteHitApi; 
                baseUrl = remoteHitApi;
                fallbackMessage = `キャッシュを確認したため、自動的に「${apiToUse}」を使用しました。`;
                cacheSource = `リモートキャッシュ (${apiToUse})`;
                console.log(`🎯 リモートキャッシュヒット: ${apiToUse} (${videoId})`);

                // ヒットしたAPIのメモリキャッシュが既に存在するか確認
                const localCacheKey = `${videoId}_${apiToUse}`;
                const localCachedData = videoCache.get(localCacheKey);
                
                if (localCachedData && (Date.now() - localCachedData.timestamp < getTtlMs(apiToUse))) {
                    console.log(`🎯 リモートキャッシュヒット後、メモリキャッシュを発見 (${apiToUse}) - ${videoId}`);
                    const finalRenderData = { ...localCachedData.renderData };
                    
                    if (selectedApi && selectedApi === apiToUse) {
                        finalRenderData.fallbackMessage = null;
                    } else {
                        finalRenderData.fallbackMessage = fallbackMessage;
                    }
                    // メモリキャッシュを返して新規取得をスキップ
                    return { renderData: finalRenderData, usedApi: apiToUse };
                }
                
                // メモリキャッシュがなければ、このまま下に進んで新規取得(ヒットしたAPIを使用)

            } else {
                console.log(`ℹ️ リモートキャッシュなし (${videoId})`);
                
                // リモートキャッシュがどれもヒットしなければ、通常通りメモリキャッシュを確認
                const normalCache = getNormalMemoryCache(videoId, selectedApi, cacheOrder);
                
                if (normalCache) {
                    console.log(`🎯 リモートキャッシュなし後、通常のメモリキャッシュを発見 (${normalCache.api}) - ${videoId}`);
                    const finalRenderData = { ...normalCache.data.renderData };
                    
                    if (selectedApi) {
                        finalRenderData.fallbackMessage = null;
                    } else {
                        finalRenderData.fallbackMessage = `キャッシュを確認したため、自動的に「${normalCache.api}」を使用しました。`;
                    }
                    // メモリキャッシュを返して新規取得をスキップ
                    return { renderData: finalRenderData, usedApi: normalCache.api };
                }

                // 通常のメモリキャッシュもなければ、デフォルト設定で新規取得へ
                apiToUse = selectedApi || defaultApi;
                baseUrl = selectedApi || defaultApi;
                cacheSource = selectedApi ? `${selectedApi} (明示指定・リモートキャッシュなし)` : `${defaultApi} (リモートキャッシュなし)`;
            }

        } else {
            // trendパラメータなしのためリモートキャッシュをスキップ (通常のメモリキャッシュは1.で確認済)
            apiToUse = selectedApi || defaultApi;
            baseUrl = selectedApi || defaultApi;
            cacheSource = selectedApi ? `${selectedApi} (明示指定・リモートキャッシュスキップ)` : `${defaultApi} (通常時・リモートキャッシュスキップ)`;
            console.log(`ℹ️ リモートキャッシュスキップ: ${apiToUse} を使用 (${videoId})`);
        }
        // ▲▲▲ ここまで ▲▲▲

        const videoData = await wakamess.getYouTube(videoId, apiToUse);
        // 情報が取れなくても再生はできるように、ここでは失敗させない (server/video-info.js)
        const Info = await videoInfoSource.fetchInfo(videoId);
        
        const watch_next_feed = serverYt.normalizeWatchNextFeed(Info.watch_next_feed);
        const channels = serverYt.extractChannels(Info);
        // 概要欄: YouTubeが省略した長いURL(…)を、本当のURLに戻す
        const description = fullDescription(Info);
        const videoInfo = {
            title: Info.primary_info?.title?.text || "",
            channels: channels,
            channelId: channels[0].id,
            channelIcon: channels[0].icon,
            channelName: channels[0].name,
            channelSubsc: channels[0].subsc,
            published: Info.primary_info?.published,
            viewCount: Info.primary_info?.view_count?.view_count?.text || "",
            likeCount: Info.primary_info?.menu?.top_level_buttons?.short_like_count || Info.primary_info?.menu?.top_level_buttons?.like_count || Info.basic_info?.like_count || "",
            description: description,
            descriptionHtml: descriptionToHtml(description, { timestamps: true }),
            watch_next_feed: watch_next_feed,
        };
        
        const degraded = await videoInfoSource.fillMissing(videoId, videoInfo);
        if (degraded) fallbackMessage = videoInfoSource.DEGRADED_MESSAGE;

        const renderData = { videoData, videoInfo, videoId, baseUrl, fallbackMessage };

        // 情報が欠けたページは覚えない (次に開いたときに、もう一度取りに行く)
        if (degraded) return { renderData, usedApi: apiToUse };

        // ★ 指定なしでアクセスしてきても、最終的に使ったAPI名をキーにして保存する
        const saveCacheKey = `${videoId}_${apiToUse}`;
        const cacheTtlMs = getTtlMs(apiToUse);

        // メモリには純粋なデータのみを保存
        saveVideoCache(saveCacheKey, {
            timestamp: Date.now(),
            renderData: renderData
        });
        console.log(`💾 メモリキャッシュに新規保存しました [ソース: ${cacheSource}] -> キー: ${saveCacheKey} (TTL: ${cacheTtlMs / 1000}秒)`);

        // APIごとの設定時間が経過後にメモリから自動削除
        setTimeout(() => {
            const currentCache = videoCache.get(saveCacheKey);
            if (currentCache && (Date.now() - currentCache.timestamp >= cacheTtlMs)) {
                videoCache.delete(saveCacheKey);
                console.log(`🗑️ メモリキャッシュの期限が切れたため解放しました: ${saveCacheKey}`);
            }
        }, cacheTtlMs);

        // 同時待機しているリクエストにも、どのAPIが使われたかを伝えるために包んで返す
        return { renderData, usedApi: apiToUse };
    })();

    // 他の同時リクエストが相乗りできるように、現在取得中として Promise を登録
    activeRequests.set(requestKey, fetchPromise);

    try {
        // 取得完了を待って画面を描画
        const { renderData, usedApi } = await fetchPromise;
        const ttlSec = getTtlSec(usedApi);
        // ログイン必須のページなので CDN には載せない (private)。ブラウザだけが短時間キャッシュする
        res.setHeader('Cache-Control', cacheControlFor(ttlSec));
        renderWatch(res, renderData, prefs);
    } catch (error) {
        return renderError(res, videoId, selectedApi || defaultApi, error, prefs);
    } finally {
        // 成功しても失敗しても、「取得中」リストからは必ず削除する
        activeRequests.delete(requestKey);
    }
}));

// 動画ページを作る。利用者が決めた画質に近いストリームを、最初に選ぶものとして渡す。
// (キャッシュに入れる renderData は利用者に依らない形のままにして、ここで毎回付け足す)
function renderWatch(res, renderData, prefs) {
    const vd = renderData.videoData || {};
    const hasAudio = Array.isArray(vd.audioUrls) && vd.audioUrls.some((a) => a && a.url);
    const preferredStreamIndex = playbackPrefs.pickStreamIndex(vd.streamUrls, prefs.quality, { hasAudio });
    return res.render('tube/watch.ejs', { ...renderData, preferredStreamIndex });
}

// エラー画面描画用の共通関数
function renderError(res, videoId, baseUrl, error, prefs) {
    console.error(`❌ 動画ページを表示できません (${videoId} / ${baseUrl}): ${error.message}`);
    res.status(500).render('tube/mattev.ejs', { 
        videoId, baseUrl, 
        serverOrderCustom: Boolean(prefs && prefs.custom), // 優先順位を決めているときは、画面の案内文を変える
        serverUrls: prefs && prefs.custom ? prefs.order : serverUrls, // エラー画面でのリスト表示は、優先順位を決めていればその順、なければ元の順番
        error: '動画を取得できませんでした。サーバーを変更して再試行してください。', 
        details: error.message 
    });
}

module.exports = router;
