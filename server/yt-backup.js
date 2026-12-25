"use strict";
// youtubei.js で YouTube から直接取れないときの予備。
// Render などのデータセンターのIPは YouTube に拒否されることがあり、コメント・関連動画・検索・チャンネルが出なくなる。
// 取り先:
//   ① YouTube Data API (公式)。環境変数 YOUTUBE_API_KEY があるときだけ。サーバーのIPに左右されない
//   ② 公開 Invidious。キー不要だが、止まっていたり拒否されていたりすることも多い
// どれも、画面がそのまま読めるように youtubei.js の結果と同じ形にして返す。取れなければ例外か null。
const axios = require("axios");
const { safeAxiosOptions, assertPublicHttpUrl } = require("./safe-url.js");

const DATA_API = "https://www.googleapis.com/youtube/v3/";
const hasKey = () => Boolean(process.env.YOUTUBE_API_KEY);
const MAX_INSTANCES = 6;
const warn = (e) => { console.error(`⚠️ ${e.message}`); return null; };

// ---- 取得 ----

async function api(resource, params) {
    try {
        // キーは URL ではなくヘッダーで送る(ログに残りにくい)
        const res = await axios.get(DATA_API + resource, { params, timeout: 6000, headers: { "X-Goog-Api-Key": process.env.YOUTUBE_API_KEY } });
        return res.data;
    } catch (e) {
        const reason = e.response?.data?.error?.errors?.[0]?.reason || e.message;
        throw Object.assign(new Error(`YouTube Data API ${resource}: ${reason}`), { reason });
    }
}
const items = (resource, params) => api(resource, params).then((d) => d.items || []);

// いくつかのインスタンスに同時に聞いて、最初に中身が返ったものを使う
async function invidious(path, params, ok) {
    const { getInvidiousInstances } = require("./wakame.js");
    const list = (await getInvidiousInstances()).slice(0, MAX_INSTANCES);
    const tries = list.map(async (instance) => {
        const base = assertPublicHttpUrl(instance);
        if (base.protocol !== "https:") throw new Error("https でない");
        const res = await axios.get(`${base.origin}/api/v1/${path}`, safeAxiosOptions({ params: { hl: "ja", region: "JP", ...params }, timeout: 5000, maxRedirects: 0, maxContentLength: 3 * 1024 * 1024 }));
        if (!ok(res.data)) throw new Error("中身が無い");
        return res.data;
    });
    try {
        return await Promise.any(tries);
    } catch {
        throw new Error(`Invidious(${list.length}件)で取れません: ${path}`);
    }
}

// ---- 表示用の形にする ----

const text = (s) => { const v = s == null ? "" : String(s); return { text: v, toString: () => v }; };
const known = (n) => n !== undefined && n !== null && n !== "";
const compact = (n) => (known(n) ? new Intl.NumberFormat("ja-JP", { notation: "compact" }).format(Number(n)) : "");
const shortViews = (n) => (known(n) ? `${compact(n)} 回視聴` : "");
const fullViews = (n) => (known(n) ? `${Number(n).toLocaleString("ja-JP")} 回視聴` : "");
const subscribers = (n) => (known(n) ? `チャンネル登録者数 ${compact(n)}人` : "");
const videoCount = (n) => (known(n) ? `${Number(n).toLocaleString("ja-JP")} 本の動画` : "");
const day = (time) => (time ? new Date(time).toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo" }) : "");
const rtf = new Intl.RelativeTimeFormat("ja");
function ago(iso) {
    const t = Date.parse(iso);
    if (!t) return "";
    const sec = (Date.now() - t) / 1000;
    for (const [unit, len] of [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]]) {
        if (sec >= len) return rtf.format(-Math.floor(sec / len), unit);
    }
    return "たった今";
}
function clock(seconds) {
    const n = Math.floor(Number(seconds) || 0);
    if (!n) return "";
    const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = String(n % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
function isoSeconds(d) {
    const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(d || "") || [];
    return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
}
// 画像URL。https だけ通す。Invidious が中継の形(/ggpht/…)で返すものは、本来の場所に直す
function imageUrl(url) {
    const u = String(url || "");
    if (u.startsWith("//")) return "https:" + u;
    if (u.startsWith("/ggpht/")) return "https://yt3.ggpht.com" + u.slice(6);
    return u.startsWith("https://") ? u : "";
}
const pick = (list) => imageUrl(list?.[Math.min(2, (list?.length || 1) - 1)]?.url); // Invidious の画像一覧(小さい順)
const thumb = (t) => (t?.medium || t?.high || t?.default)?.url || "";              // Data API の画像
const unescapeHtml = (s) => String(s || "").replace(/&(amp|lt|gt|quot|#39);/g, (_, k) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[k]);

function video(v) {
    return {
        type: "Video", id: v.id, title: text(v.title),
        author: { id: v.channelId || "N/A", name: v.channelName || "", thumbnails: v.icon ? [{ url: v.icon }] : [] },
        duration: text(clock(v.seconds)), view_count: text(v.views), short_view_count: text(v.views),
        published: text(v.published), description_snippet: text(String(v.description || "").slice(0, 200)), isLive: Boolean(v.live),
    };
}
const invVideo = (v) => video({
    id: v.videoId, title: v.title, channelId: v.authorId, channelName: v.author, icon: pick(v.authorThumbnails), seconds: v.lengthSeconds,
    views: known(v.viewCount) ? shortViews(v.viewCount) : (v.viewCountText ? `${v.viewCountText} 回視聴`.replace(/回視聴.*回視聴/, "回視聴") : ""),
    published: v.publishedText, description: v.description, live: v.liveNow,
});
const apiVideo = (v) => video({
    id: v.id, title: v.snippet.title, channelId: v.snippet.channelId, channelName: v.snippet.channelTitle,
    seconds: isoSeconds(v.contentDetails?.duration), views: shortViews(v.statistics?.viewCount), published: ago(v.snippet.publishedAt),
    description: v.snippet.description, live: v.snippet.liveBroadcastContent === "live",
});
const VIDEO_PARTS = "snippet,statistics,contentDetails";
const videosById = (ids) => (ids.length ? items("videos", { part: VIDEO_PARTS, id: ids.slice(0, 50).join(",") }) : Promise.resolve([]));
const playlistVideoIds = (playlistId, max) => items("playlistItems", { part: "contentDetails", playlistId, maxResults: max }).then((list) => list.map((i) => i.contentDetails.videoId));

// ---- 動画の情報と関連動画 ----

async function apiMeta(id) {
    const [v] = await items("videos", { part: VIDEO_PARTS, id });
    if (!v) return null;
    const [ch] = await items("channels", { part: "snippet,statistics", id: v.snippet.channelId }).catch(() => []);
    return {
        title: v.snippet.title, description: v.snippet.description, published: day(v.snippet.publishedAt),
        views: v.statistics?.viewCount, likes: v.statistics?.likeCount, categoryId: v.snippet.categoryId,
        channelId: v.snippet.channelId, channelName: v.snippet.channelTitle,
        icon: thumb(ch?.snippet?.thumbnails), subs: ch?.statistics?.hiddenSubscriberCount ? undefined : ch?.statistics?.subscriberCount,
    };
}

// 公式APIには「関連動画」が無いので、同じチャンネルの新しい動画と、同じカテゴリの人気動画を交互に並べる
async function apiRelated(id, meta) {
    const [same, popular] = await Promise.all([
        playlistVideoIds("UU" + meta.channelId.slice(2), 11).then(videosById).catch(() => []),
        items("videos", { part: VIDEO_PARTS, chart: "mostPopular", regionCode: "JP", videoCategoryId: meta.categoryId, maxResults: 12 }).catch(() => []),
    ]);
    const seen = new Set([id]), out = [];
    for (let i = 0; i < Math.max(same.length, popular.length); i++) {
        for (const v of [same[i], popular[i]]) {
            if (v && !seen.has(v.id)) { seen.add(v.id); out.push(apiVideo(v)); }
        }
    }
    return out;
}

async function info(id) {
    // 関連動画は Invidious にしか「本物」が無いので、キーがあっても同時に聞く
    const [fromApi, inv] = await Promise.all([
        hasKey() ? apiMeta(id).catch(warn) : null,
        invidious(`videos/${encodeURIComponent(id)}`, {}, (d) => d && d.title).catch(warn),
    ]);
    const meta = fromApi || (inv && {
        title: inv.title, description: inv.description, published: inv.published ? day(inv.published * 1000) : inv.publishedText,
        views: inv.viewCount, likes: inv.likeCount, channelId: inv.authorId, channelName: inv.author,
        icon: pick(inv.authorThumbnails), subsText: inv.subCountText,
    });
    if (!meta) return null;
    let related = (inv?.recommendedVideos || []).filter((v) => v.videoId).map(invVideo);
    if (!related.length && fromApi) related = await apiRelated(id, fromApi);
    const likes = compact(meta.likes);
    return {
        primary_info: {
            title: text(meta.title), published: text(meta.published), view_count: { view_count: text(fullViews(meta.views)) },
            menu: { top_level_buttons: { short_like_count: likes } },
        },
        secondary_info: {
            owner: {
                author: { id: meta.channelId, name: meta.channelName, thumbnails: meta.icon ? [{ url: meta.icon }] : [] },
                subscriber_count: text(meta.subsText ? `チャンネル登録者数 ${meta.subsText}人` : subscribers(meta.subs)),
            },
            description: text(meta.description),
        },
        basic_info: { id, title: meta.title, short_description: meta.description, like_count: likes },
        watch_next_feed: related,
    };
}

// ---- コメント ----

function comment(c) {
    return {
        comment: {
            author: { id: c.authorId || "", name: c.name, thumbnails: c.icon ? [{ url: c.icon }] : [] },
            content: text(c.body), like_count: compact(c.likes), reply_count: c.replies || "", published_time: c.published,
            is_pinned: Boolean(c.pinned), is_hearted: Boolean(c.hearted), author_is_channel_owner: Boolean(c.owner),
        },
    };
}

async function comments(id) {
    if (hasKey()) {
        try {
            const threads = await items("commentThreads", { part: "snippet", videoId: id, maxResults: 50, order: "relevance", textFormat: "plainText" });
            return {
                contents: threads.map((t) => {
                    const s = t.snippet.topLevelComment.snippet, author = s.authorChannelId?.value;
                    return comment({
                        authorId: author, name: s.authorDisplayName, icon: imageUrl(s.authorProfileImageUrl), body: s.textDisplay,
                        likes: s.likeCount, replies: t.snippet.totalReplyCount, published: ago(s.publishedAt), owner: author && author === t.snippet.channelId,
                    });
                }),
            };
        } catch (e) {
            if (e.reason === "commentsDisabled") return { contents: [] };
            warn(e);
        }
    }
    const data = await invidious(`comments/${encodeURIComponent(id)}`, {}, (d) => Array.isArray(d?.comments));
    return {
        contents: data.comments.map((c) => comment({
            authorId: c.authorId, name: c.author, icon: pick(c.authorThumbnails), body: c.content, likes: c.likeCount,
            replies: c.replies?.replyCount, published: c.publishedText, pinned: c.isPinned, hearted: c.creatorHeart, owner: c.authorIsChannelOwner,
        })),
    };
}

// ---- 検索 ----

const channelCard = (c) => ({
    type: "Channel", id: c.id, author: { id: c.id, name: c.name, thumbnails: c.icon ? [{ url: c.icon }] : [] },
    title: text(c.name), subscriber_count: text(c.subs), video_count: text(c.videos), videos: text(c.videos), description_snippet: text(c.description),
});
const playlistCard = (p) => ({
    type: "Playlist", id: p.id, title: text(p.title), video_count: text(p.count), author: { id: p.channelId || "N/A", name: p.channelName || "", thumbnails: [] },
    first_videos: p.firstVideo ? [{ id: p.firstVideo }] : [], endpoint: { payload: { videoId: p.firstVideo || "" } },
});

async function apiSearch(q, filters) {
    const videoOnly = filters.type === "video" || filters.type === "live" || filters.duration;
    const hours = { hour: 1, today: 24, week: 168, month: 720, year: 8760 }[filters.date];
    const found = await items("search", {
        part: "snippet", q, maxResults: 25, regionCode: "JP", relevanceLanguage: "ja",
        type: videoOnly ? "video" : filters.type || "video,channel,playlist",
        order: { upload_date: "date", view_count: "viewCount", rating: "rating" }[filters.sort],
        publishedAfter: hours ? new Date(Date.now() - hours * 3600000).toISOString() : undefined,
        videoDuration: filters.duration, eventType: filters.type === "live" ? "live" : undefined,
    });
    // 再生時間・視聴回数は検索結果に無いので、まとめて取り直す
    const details = new Map((await videosById(found.map((i) => i.id.videoId).filter(Boolean))).map((v) => [v.id, v]));
    return found.map(({ id, snippet: s }) => {
        if (id.videoId) return details.has(id.videoId) ? apiVideo(details.get(id.videoId)) : null;
        if (id.channelId) return channelCard({ id: id.channelId, name: unescapeHtml(s.title), icon: thumb(s.thumbnails), description: unescapeHtml(s.description) });
        return playlistCard({ id: id.playlistId, title: unescapeHtml(s.title), channelId: s.channelId, channelName: unescapeHtml(s.channelTitle) });
    }).filter(Boolean);
}

async function search(q, filters = {}) {
    if (hasKey()) {
        const results = await apiSearch(q, filters).catch(warn);
        if (results?.length) return { results, next: "" };
    }
    const found = await invidious("search", {
        q, type: filters.type === "live" ? "video" : filters.type || "all", features: filters.type === "live" ? "live" : undefined,
        date: filters.date, duration: filters.duration, sort: filters.sort === "view_count" ? "views" : undefined,
    }, (d) => Array.isArray(d) && d.length > 0);
    const results = found.map((v) => {
        if (v.type === "video") return invVideo(v);
        if (v.type === "channel") return channelCard({ id: v.authorId, name: v.author, icon: pick(v.authorThumbnails), subs: subscribers(v.subCount), videos: videoCount(v.videoCount), description: v.description });
        if (v.type === "playlist") return playlistCard({ id: v.playlistId, title: v.title, count: videoCount(v.videoCount), channelId: v.authorId, channelName: v.author, firstVideo: v.videos?.[0]?.videoId });
        return null;
    }).filter(Boolean);
    return { results, next: "" };
}

// ---- チャンネル ----

// channel.ejs / getChannelTab が使う、整えた後の1件
const entry = (v, itemType = "video") => ({
    itemType, id: v.id, title: String(v.title), duration: v.duration.text, views: v.view_count.text, published: v.published.text, isLive: v.isLive,
});
const listEntry = (id, title, count, thumbnail) => ({ itemType: "playlist", id, title, count, thumbnail });
const channelData = (c, videos) => ({
    channel: {
        metadata: { title: c.name, avatar: c.icon ? [{ url: c.icon }] : [], description: c.description },
        header: {
            content: {
                banner: { image: c.banner ? [{ url: c.banner }] : [] },
                metadata: { metadata_rows: [{ metadata_parts: [{ text: c.handle || "" }] }, { metadata_parts: [{ text: c.subs || "" }, { text: c.videos || "" }] }] },
            },
        },
    },
    shelves: videos.length ? [{ title: text("最近の動画"), items: videos.map((v) => entry(v)) }] : [],
});

async function channel(id) {
    if (hasKey()) {
        try {
            const [c] = await items("channels", { part: "snippet,statistics,brandingSettings", id });
            if (c) {
                const videos = await playlistVideoIds("UU" + id.slice(2), 30).then(videosById).catch(() => []);
                return channelData({
                    name: c.snippet.title, icon: thumb(c.snippet.thumbnails), description: c.snippet.description, handle: c.snippet.customUrl,
                    banner: imageUrl(c.brandingSettings?.image?.bannerExternalUrl),
                    subs: c.statistics?.hiddenSubscriberCount ? "" : subscribers(c.statistics?.subscriberCount), videos: videoCount(c.statistics?.videoCount),
                }, videos.map(apiVideo));
            }
        } catch (e) { warn(e); }
    }
    const path = `channels/${encodeURIComponent(id)}`;
    const [c, list] = await Promise.all([
        invidious(path, {}, (d) => d && d.author),
        invidious(`${path}/videos`, {}, (d) => Array.isArray(d?.videos)).catch(warn),
    ]);
    return channelData({
        name: c.author, icon: pick(c.authorThumbnails), description: c.description, banner: imageUrl(c.authorBanners?.[0]?.url), subs: subscribers(c.subCount),
    }, (list?.videos || []).map(invVideo));
}

// タブごとの再生リスト(channel.ejs の「すべて再生」と同じ、UU… の形)
const TAB_PLAYLISTS = {
    videos: { newest: "UULF", popular: "UULP" },
    shorts: { newest: "UUSH", popular: "UUPS" },
    live: { newest: "UULV", popular: "UUPV" },
};

async function channelTab(id, tab, sort = "newest") {
    const done = (list) => ({ items: list, tab, sort });
    if (hasKey()) {
        try {
            const prefix = TAB_PLAYLISTS[tab]?.[sort];
            if (prefix) {
                const videos = await playlistVideoIds(prefix + id.slice(2), 50).then(videosById);
                if (videos.length) return done(videos.map((v) => entry(apiVideo(v), tab === "shorts" ? "short" : "video")));
            } else if (tab === "playlists") {
                const lists = await items("playlists", { part: "snippet,contentDetails", channelId: id, maxResults: 50 });
                if (lists.length) return done(lists.map((p) => listEntry(p.id, p.snippet.title, videoCount(p.contentDetails?.itemCount), thumb(p.snippet.thumbnails))));
            }
        } catch (e) { warn(e); }
    }
    const name = { videos: "videos", shorts: "shorts", live: "streams", playlists: "playlists", releases: "releases" }[tab];
    if (!name) return null;
    const data = await invidious(`channels/${encodeURIComponent(id)}/${name}`, { sort_by: sort }, (d) => Array.isArray(d?.videos) || Array.isArray(d?.playlists));
    if (data.playlists) return done(data.playlists.map((p) => listEntry(p.playlistId, p.title, videoCount(p.videoCount), imageUrl(p.playlistThumbnail))));
    return done(data.videos.map((v) => entry(invVideo(v), tab === "shorts" ? "short" : "video")));
}

// ---- 再生リスト ----

const playlistData = (info, videos) => ({
    info: { ...info, total_items: videoCount(videos.length) },
    items: videos.map((v, i) => ({ ...v, index: i + 1 })),
    has_continuation: false,
});

async function playlist(id) {
    if (hasKey()) {
        try {
            const [meta] = await items("playlists", { part: "snippet", id }).catch(() => []);
            let videos = [], pageToken;
            for (let page = 0; page < 4; page++) { // 最大200本
                const data = await api("playlistItems", { part: "snippet", playlistId: id, maxResults: 50, pageToken });
                videos = videos.concat((data.items || []).filter((i) => i.snippet.videoOwnerChannelId).map(({ snippet: s }) => ({
                    id: s.resourceId.videoId, title: s.title, duration: "", views: "", published: "", channelName: s.videoOwnerChannelTitle, channelId: s.videoOwnerChannelId,
                })));
                pageToken = data.nextPageToken;
                if (!pageToken) break;
            }
            if (videos.length) {
                const s = meta?.snippet;
                // UU… (チャンネルの全動画) は playlists.list に出ないので、題名は1本目のチャンネル名から作る
                return playlistData({
                    title: s?.title || `${videos[0].channelName} の動画`, thumbnails: s ? [{ url: thumb(s.thumbnails) }] : [],
                    author: { id: s?.channelId || videos[0].channelId, name: s?.channelTitle || videos[0].channelName, thumbnails: [] },
                }, videos);
            }
        } catch (e) { warn(e); }
    }
    const data = await invidious(`playlists/${encodeURIComponent(id)}`, {}, (d) => Array.isArray(d?.videos) && d.videos.length > 0);
    return playlistData(
        { title: data.title, thumbnails: [], author: { id: data.authorId, name: data.author, thumbnails: [] } },
        data.videos.map((v) => ({ id: v.videoId, title: v.title, duration: clock(v.lengthSeconds), views: "", published: "", channelName: v.author, channelId: v.authorId })),
    );
}

// ---- ショートの検索 ----

async function shorts(q) {
    const isShort = (seconds) => seconds > 0 && seconds <= 180;
    if (hasKey()) {
        try {
            const found = await items("search", { part: "id", q, type: "video", videoDuration: "short", maxResults: 50, regionCode: "JP", relevanceLanguage: "ja" });
            const videos = await videosById(found.map((i) => i.id.videoId).filter(Boolean));
            const list = videos.filter((v) => isShort(isoSeconds(v.contentDetails?.duration))).map((v) => ({ id: v.id, title: v.snippet.title }));
            if (list.length) return list;
        } catch (e) { warn(e); }
    }
    const data = await invidious("search", { q, type: "video", duration: "short" }, (d) => Array.isArray(d) && d.length > 0);
    return data.filter((v) => v.videoId && isShort(v.lengthSeconds)).map((v) => ({ id: v.videoId, title: v.title }));
}

module.exports = { info, comments, search, channel, channelTab, playlist, shorts };
