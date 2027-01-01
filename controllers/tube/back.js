const wrap = require("../../server/async-handler.js");
const axios = require("axios");
const express = require("express");
const router = express.Router();
const path = require("path");
const https = require('https');
const undici = require("undici");
const { isVideoId } = require("../../server/safe-id.js");
const miniget = require("miniget");

// undici v6以降は maxRedirections を request() に渡せないため
// redirect interceptor を使ったディスパッチャーを作成する
const redirectDispatcher = new undici.Agent().compose(
  undici.interceptors.redirect({ maxRedirections: 4 })
);
const bodyParser = require("body-parser");
const serverYt = require("../../server/youtube.js");
const wakamess = require("../../server/wakame.js");
const { isTrustedProxyRequest, netlifyEnvironment } = require("../../server/client-ip.js");

router.use(express.urlencoded({ extended: true }));
router.use(express.json());

const user_agent = process.env.USER_AGENT || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.198 Safari/537.36";

// Netlify の画像CDNへ委譲する判定。ヘッダだけでは信用せず、
// Netlifyの環境変数と、信用できるソケット経路の両方を要求する。
// 直接公開されたサーバーで x-nf-request-id を付けられても委譲しない。
function isNetlifyReq(req) {
  return netlifyEnvironment() && isTrustedProxyRequest(req);
}

function redirectNetlifyImage(res, url) {
  return res.redirect(
    302, 
    `/.netlify/images?url=${encodeURIComponent(url)}`
  );
}

router.get('/suggest', (req, res) => {
    // 文字列で、長すぎないものだけ受け付ける (?keyword=a&keyword=b のような配列は拒否)
    const keyword = typeof req.query.keyword === 'string' ? req.query.keyword.slice(0, 200) : '';
    if (!keyword) return res.json([]);
    const options = {
        hostname: 'www.google.com',
        path: `/complete/search?client=youtube&hl=ja&ds=yt&q=${encodeURIComponent(keyword)}`,
        method: 'GET',
        headers: {
            'User-Agent': 'Mozilla/5.0'
        }
    };
    // 平文の http ではなく https で問い合わせる
    const request = https.request(options, (response) => {
        let data = '';
        response.on('data', (chunk) => {
            data += chunk;
        });
        response.on('end', () => {
            const jsonString = data.substring(data.indexOf('['), data.lastIndexOf(']') + 1);

            try {
                const suggestionsArray = JSON.parse(jsonString);
                const suggestions = suggestionsArray[1].map(i => i[0]);
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.json(suggestions);
            } catch (error) {
                console.error('JSON parse error:', error);
                res.status(500).send({ error: 'えらー。あらら' });
            }
        });
    });
    request.on('error', (error) => {
        console.error('Request error:', error);
        if (!res.headersSent) res.status(500).send({ error: 'えらー。あらら' });
    });
    // 応答が返ってこないときに、リクエストが残り続けないようにする
    request.setTimeout(5000, () => request.destroy(new Error('suggest timeout')));
    request.end();
});

// ★ サムネイル取得（NetlifyのCDN委譲＋フォールバックの完全ハイブリッド化）
router.get("/vi*", wrap(async (req, res) => {
  const isNetlify = isNetlifyReq(req); // 動的判定
  const range = req.headers.range;
  const urlPath = req.url.split("?")[0];
  const parts = urlPath.split("/");
  
  let videoId = "";
  let requestedQuality = "";
  
  // /vi/動画ID/画質.jpg の形式からIDと画質を抽出
  if (parts.length >= 4 && parts[1] === "vi") {
    videoId = parts[2];
    requestedQuality = parts[3];
  }
  
  // フォールバックする順番
  const fallbackList = ['maxresdefault.jpg', 'sddefault.jpg', 'hqdefault.jpg', 'mqdefault.jpg', 'default.jpg'];
  const qualitiesToTry = [];
  
  // まず最初に要求された画質を試す
  if (requestedQuality) {
    qualitiesToTry.push(requestedQuality);
  }
  
  // 指定された順番でフォールバックリストを追加 (重複排除)
  fallbackList.forEach(q => {
    if (!qualitiesToTry.includes(q)) {
      qualitiesToTry.push(q);
    }
  });
  
  let headersForwarded = false;
  let success = false;
  
  for (const quality of qualitiesToTry) {
    const targetUrl = videoId ? `https://i.ytimg.com/vi/${videoId}/${quality}` : `https://i.ytimg.com${urlPath}`;
    
    try {
      const request = await undici.request(targetUrl, {
        headers: {
          "User-Agent": user_agent,
          ...(range && { range })
        },
        dispatcher: redirectDispatcher
      });
      
      // 画像が存在した場合 (200 OK または 206 Partial Content)
      if (request.statusCode === 200 || request.statusCode === 206) {
        
        // 【Netlify環境の場合】
        // 存在するURL（画質）が確定した時点で、Netlify Image CDNへリダイレクトして終了！
        if (isNetlify) {
          await request.body.dump(); // 読みかけのレスポンスボディを破棄
          return redirectNetlifyImage(res, targetUrl);
        }

        // 【ローカルなどの通常環境の場合】
        res.status(request.statusCode);
        if (!headersForwarded) {
          for (const h of ["Accept-Ranges", "Content-Type", "Content-Range", "Content-Length", "Cache-Control"]) {
            const headerValue = request.headers[h.toLowerCase()];
            if (headerValue) res.setHeader(h, headerValue);
          }
          headersForwarded = true;
        }
        request.body.pipe(res);
        request.body.on('error', err => {
          console.error(err);
          if (!res.headersSent) res.status(500).send(err.toString());
        });
        success = true;
        break; // 成功したため、フォールバックのループを抜ける
      } else {
        // 404などで画像がない場合はデータを破棄して次の画質へ
        await request.body.dump();
      }
    } catch (err) {
      console.error(`Fetch failed for ${targetUrl}:`, err.message);
      // エラー時も次の画質を試す
    }
  }
  
  // 全ての画質が取得できなかった場合の最終手段
  if (!success) {
    if (isNetlify) {
      // Netlifyで万が一全て失敗した場合は、デフォルトURLを投げて委譲
      return redirectNetlifyImage(res, `https://i.ytimg.com${urlPath}`);
    }

    try {
      const stream = miniget(`https://i.ytimg.com${urlPath}`, {
        headers: {
          "User-Agent": user_agent
        }
      });
      stream.on('error', err => {
        console.error("minigetエラー:", err);
        if (!res.headersSent) res.status(500).send(err.toString());
      });
      stream.pipe(res);
    } catch (err) {
      if (!res.headersSent) res.status(500).send(err.toString());
    }
  }
}));

// ★ リリース(アルバム)カバー画像など、i9.ytimg.com/s_p/{id}/{quality}.jpg 形式のサムネ用プロキシ
// /vi/{videoId}/{quality} と違い、こちらは番号付きサブドメイン間でミラーされておらず、
// 元のホスト（例: i9.ytimg.com）にそのまま当てないと404になる。そのため toProxyThumb 側で
// クエリに __h=元のホスト名 を付与してもらい、ここでそれを見て転送先ホストを決める。
router.get("/s_p/*", wrap(async (req, res) => {
  const range = req.headers.range;

  const reqUrl = new URL(req.url, "http://dummy");
  const hostParam = reqUrl.searchParams.get("__h") || "";
  // __h は i0〜i9.ytimg.com / i.ytimg.com のみ許可（他ホストへの転送を防ぐ）
  const host = /^i\d*\.ytimg\.com$/.test(hostParam) ? hostParam : "i.ytimg.com";
  reqUrl.searchParams.delete("__h");

  const targetUrl = `https://${host}${reqUrl.pathname}${reqUrl.search}`;

  try {
    const request = await undici.request(targetUrl, {
      headers: {
        "User-Agent": user_agent,
        ...(range && { range })
      },
      dispatcher: redirectDispatcher
    });

    res.status(request.statusCode);
    for (const h of ["Accept-Ranges", "Content-Type", "Content-Range", "Content-Length", "Cache-Control"]) {
      const headerValue = request.headers[h.toLowerCase()];
      if (headerValue) res.setHeader(h, headerValue);
    }
    request.body.pipe(res);
    request.body.on('error', err => {
      console.error(err);
      if (!res.headersSent) res.status(500).send(err.toString());
    });
  } catch (err) {
    console.error(`Fetch failed for ${targetUrl}:`, err.message);
    if (!res.headersSent) res.status(500).send({ error: 'えらー。あらら' });
  }
}));

router.get(["/yt3/*", "/ytc/*"], wrap(async (req, res) => {
  const isNetlify = isNetlifyReq(req); // 動的判定

  // Netlifyでは画像CDNへ委譲 (netlify.tomlで許可されているため動作します)
  if (isNetlify) {
    let url;

    if (req.url.startsWith("/yt3/")) {
      url = "https://yt3.ggpht.com" + req.url.slice(4);
    } else {
      url = "https://yt3.ggpht.com" + req.url;
    }

    return redirectNetlifyImage(res, url);
  }

  let url = null;
  if (req.url.startsWith("/yt3/")){
    url = req.url.slice(4);
  }else{
    url = req.url;
  }
  let headersForwarded = false;
  let errLength = 0;
  const range = req.headers.range;
  try {
    const request = await undici.request("https://yt3.ggpht.com" + url, {
      headers: {
        "User-Agent": user_agent,
        range
      },
      dispatcher: redirectDispatcher
    })
    if (!headersForwarded) {
      res.status(request.statusCode);
      for (const h of ["Accept-Ranges", "Content-Type", "Content-Range", "Content-Length", "Cache-Control"]) {
        const headerValue = request.headers[h.toLowerCase()];
        if (headerValue) res.setHeader(h, headerValue);
      }
    }
    errLength = 0;
    request.body.pipe(res);
  } catch (err) {
    res.destroy();
  }
}));

router.get('/comment/:id', wrap(async (req, res) => {
    const id = req.params.id;
    if (!isVideoId(id)) return res.status(400).send('videoIDが正しくありません');
    try {
        const cm = await serverYt.getComments(id);
        res.render('tube/back/comment', { cm });
   } catch (error) {
        // error.ejs が使うのは title / content (以前は渡す値が違っていて描画に失敗していた)
        res.status(500).render('error.ejs', {
      title: 'エラー',
      content: 'コメントを取得できません'
    });
  }
}));

router.get('/next/:id', wrap(async (req, res) => {
    const id = req.params.id;
    if (!isVideoId(id)) return res.status(400).send('videoIDが正しくありません');
    try {
        const info = await serverYt.infoGet(id);
        // 生の関連動画は新形式(LockupView)で返ってくるため、そのまま渡すと next.ejs は1件も表示できない。
        // 動画ページと同じ変換済みの関連動画を渡す。
        const videoInfo = { watch_next_feed: serverYt.normalizeWatchNextFeed(info.watch_next_feed) };
        res.render('tube/back/next', { videoInfo });
   } catch (error) {
        res.status(500).render('error.ejs', {
      title: 'エラー',
      content: '関連動画を取得できません'
    });
  }
}));

router.get("/info/:id", wrap(async (req, res) => {
  if (!isVideoId(req.params.id)) return res.status(400).send('videoIDが正しくありません');
  try {
                res.json(await serverYt.infoGet(req.params.id));
        } catch (error) {
                console.error(error);
                try {
                        res.status(500).render("error.ejs", {
                                title: "youtube.js Error",
                                content: error
                        });
                } catch (error) {
                        console.error(error);
                }
        }
}));

// 字幕トラックの一覧 (JSON)
router.get('/captions/:id', wrap(async (req, res) => {
  if (!isVideoId(req.params.id)) return res.status(400).json({ error: 'videoIDが正しくありません' });
  try {
    const tracks = await serverYt.getCaptionTracks(req.params.id);
    res.set('Cache-Control', 'private, max-age=600');
    res.json(serverYt.publicCaptionTracks(tracks));
  } catch (error) {
    console.error('captions list error:', error && error.message);
    res.status(502).json({ error: '字幕の一覧を取得できませんでした' });
  }
}));

// 字幕の本文 (WebVTT)。?tlang=ja で自動翻訳
router.get('/captions/:id/:index', wrap(async (req, res) => {
  if (!isVideoId(req.params.id)) return res.status(400).send('videoIDが正しくありません');
  const index = Number(req.params.index);
  if (!Number.isInteger(index) || index < 0 || index > 200) return res.status(400).send('字幕の番号が正しくありません');
  try {
    const vtt = await serverYt.getCaptionVtt(req.params.id, index, typeof req.query.tlang === 'string' ? req.query.tlang : '');
    res.set('Cache-Control', 'private, max-age=600');
    res.type('text/vtt; charset=utf-8').send(vtt);
  } catch (error) {
    console.error('captions vtt error:', error && error.message);
    res.status(error && error.status === 404 ? 404 : 502).type('text/plain; charset=utf-8').send('字幕を取得できませんでした');
  }
}));

router.get("/nextvideo/:id", wrap(async (req, res) => {
  if (!isVideoId(req.params.id)) return res.status(400).send('videoIDが正しくありません');
  try {
    const info = await serverYt.infoGet(req.params.id)
    if(info.watch_next_feed){
      // return が無いと、成功したあとで必ず下の throw に進み、毎回エラーログが出ていた
      return res.json(info.watch_next_feed);
    }

    throw new Error(`Failed to get nextvideo`);
        } catch (error) {
                console.error(error);
                try {
                        res.status(500).render("error.ejs", {
                                title: "youtube.js Error",
                                content: error
                        });
                } catch (error) {
                        console.error(error);
                }
        }
}));

router.get('/stream/api/:id', wrap(async (req, res) => {
  if (!isVideoId(req.params.id)) return res.status(400).json({ error: 'videoIDが正しくありません' });
  try {
    const videoData = await wakamess.getYouTube(req.params.id);
    res.json(videoData);
  } catch (error) {
    // res.json(error) だと Error は {} になり、HTTP 200 で返ってしまっていた
    res.status(500).json({ error: error && error.message ? error.message : 'unknown error' });
  }
}));

router.get("/search", wrap(async (req, res) => {
        let query = req.query.q;
        let page = Math.min(Math.max(1, Math.floor(Number(req.query.p)) || 1), 10); // 10ページまで
    try {
                res.render("tube/back/search.ejs", {
                        res: await serverYt.search(query, page),
                        query: query,
                        page
                });
        } catch (error) {
                console.error(error);
                try {
                        res.status(500).render("error.ejs", {
                                title: "ytsr Error",
                                content: error
                        });
                } catch (error) {
                        console.error(error);
                }
        }
}));

// 検索の「もっと読み込む」: 続きの1ページ分を、カードのHTMLと次の合言葉(JSON)で返す。
//   t = 検索ページ(/wkt/s)か、前回のこの呼び出しが返した合言葉
//   400: 合言葉の形が違う / 410: 期限切れ・上限に達した (画面は「ページを読み込み直す」を案内する) / 502: YouTube から取れなかった
router.get('/search/more', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const t = typeof req.query.t === 'string' ? req.query.t : '';
  let more;
  try {
    more = await serverYt.searchMore(t);
  } catch (error) {
    console.error('search more error:', error && error.message);
    return res.status(502).json({ error: '続きを取得できませんでした' });
  }
  if (more.error === 'bad') return res.status(400).json({ error: '続きの指定が正しくありません' });
  if (more.error === 'expired') return res.status(410).json({ error: '続きの有効期限が切れました' });
  if (more.error) return res.status(502).json({ error: '続きを取得できませんでした' });
  res.render('tube/search-cards.ejs', { results: more.results }, (err, html) => {
    if (err) {
      console.error('search more render error:', err && err.message);
      return res.status(502).json({ error: '続きを表示できませんでした' });
    }
    res.json({ html, next: more.next || '', count: more.results.length });
  });
}));

router.get("/wakame/refresh", wrap(async (req, res) => {
  try {
    // getapis は server/wakame.js 側にある (serverYt には無く、以前は常に失敗していた)
    await wakamess.getapis();
                res.json("ok");
        } catch (error) {
                console.error(error);
                try {
                        res.status(500).render("error.ejs", {
                                title: "Error",
                                content: error
                        });
                } catch (error) {
                        console.error(error);
                }
        }
}));

module.exports = router;
// テスト用。router 自体はそのまま mount できる。
module.exports.isNetlifyReq = isNetlifyReq;
