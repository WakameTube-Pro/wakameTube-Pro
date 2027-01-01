"use strict";
const express = require("express");
const path = require("path");
const compression = require("compression");
const bodyParser = require("body-parser");
const serverYt = require("./server/youtube.js");
const cookieParser = require("cookie-parser");
const auth = require("./server/auth.js");
const clientIpMod = require("./server/client-ip.js");
const metrics = require("./server/metrics.js");
// ログインの「まちがえた回数」の制限(同じ回線から、10分に30回まで。LOGIN_MAX_FAILS / LOGIN_FAIL_WINDOW_SEC で変えられる)
const loginLimiter = require("./server/login-limit.js").fromEnv();

const app = express();

// Express の trust proxy = 1 は、プロキシ1段だけを信用する単純な設定で、
// 複数プロキシのチェーンや偽装された転送ヘッダを安全に扱えない。
// 代わりに、信用できる経路だけから req.ip / req.secure を決める(server/client-ip.js)。
app.use((req, res, next) => {
    Object.defineProperty(req, "ip", { configurable: true, get: () => clientIpMod.clientIp(req) });
    Object.defineProperty(req, "secure", { configurable: true, get: () => clientIpMod.isSecureRequest(req) });
    next();
});

// サーバーの稼働状況・機種別使用率を /api/health と /blog/b/stats に集計する
app.use(metrics.middleware);

// 通信の暗号化(サーバーと端末の間は、常にHTTPS)。
// 静的ファイル(public 配下)・ログイン確認・エラーの応答も含めるため、どの処理よりも前に置く。
// 信用できるプロキシ(Render/Railway/Koyeb/Vercel/Netlifyなど)から来た
// X-Forwarded-Proto: http のときだけ、https:// へ 308(メソッドとボディを保ったまま転送)で送り直す。
// 直接接続の利用者が X-Forwarded-Proto を偽装しても、暗号化済みと判定できないようにする。
// ヘッダーが無いとき(ローカルでの動作確認や自動テストのように、素のhttpを直接話す環境)は何もしない。
// 埋め込み(iframe)はそのまま使えるように、X-Frame-Options や frame-ancestors は付けないこと。
app.use((req, res, next) => {
    if (req.secure) {
        // このサイトは今後もHTTPSだけを使うと、ブラウザに覚えさせる(HSTS)
        res.set("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
        // ページの中に http:// の読み込み・送信先があっても、ブラウザが https:// に直してから通信する
        res.set("Content-Security-Policy", "upgrade-insecure-requests");
        return next();
    }
    if (!clientIpMod.forwardedProtocol(req) || !req.headers.host) return next();
    const host = req.headers.host;
    // Host ヘッダをそのまま redirect 先に使わないよう、DNS 名と port だけを許可する
    if (!/^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(host)) return res.status(400).type("text/plain; charset=utf-8").send("invalid host");
    return res.redirect(308, `https://${host}${req.originalUrl}`);
});

app.use(compression());
app.use(express.static(path.join(__dirname, "public")));
app.set("view engine", "ejs");
// ライト/ダーク切り替えを、Tailwind で作った画面に自動で入れる(res.render を包む)
app.use(require("./server/theme.js").middleware);
app.set("views", path.join(__dirname, "views"));
app.use(bodyParser.urlencoded({ extended: true }));

// ② ログインなしで開けるページ。
//    public 配下のファイル(css/js/robots.txt など)は上の express.static が先に返すので、ここに来るのは /login だけ。
const PUBLIC_PATHS = new Set(["/login", "/login/", "/favicon.ico"]);

function isPublicPath(p) {
    // 末尾スラッシュや大文字小文字の揺れ(/Login)でもログイン画面を開けるようにする
    return PUBLIC_PATHS.has(p) || PUBLIC_PATHS.has(p.toLowerCase()) || p.toLowerCase().replace(/\/+$/, "") === "/login";
}

app.use(cookieParser());

// 他のサイトからの呼び出しを拒否する (他サイトのJavaScript、画像・フォーム送信など)。
// 他サイトからの「ページ移動」(リンクで開く・iframeに埋め込む。どちらもGET)だけは許可する。
// CORSは使わないので、他サイトのJavaScriptはこのサイトの中身を読めない。
function isCrossSite(req) {
    const site = req.get("sec-fetch-site");
    if (site === "cross-site") return true;
    const origin = req.get("origin"); // Sec-Fetch-* を送らない古いブラウザ向けの確認
    if (origin) {
        try { return new URL(origin).host !== req.get("host"); } catch (e) { return true; }
    }
    // Referer も Origin と同じく、送信元を確認できるブラウザの情報
    const referer = req.get("referer");
    if (referer) {
        try { return new URL(referer).host !== req.get("host"); } catch (e) { return true; }
    }
    return false;
}
app.use((req, res, next) => {
    // ログイン画面と public 配下は、他サイトからのリンク・iframe でも開けるようにする
    // (ここを塞ぐと、ログインしていない人が /login すら開けず 403 forbidden になる)
    if (isPublicPath(req.path)) return next();
    const dest = req.get("sec-fetch-dest");
    const isPage = req.get("sec-fetch-mode") === "navigate" && (dest === "document" || dest === "iframe" || dest === "frame") && (req.method === "GET" || req.method === "HEAD");
    if (isCrossSite(req) && !isPage) return res.status(403).json({ error: "forbidden" });

    // SameSite=None の Cookie は iframe のため必要だが、そのままだと跨サイトの
    // 状態変更リクエストに Cookie が付く。ブラウザの Fetch Metadata / Origin /
    // Referer のいずれも無い authenticated な変更リクエストは受け付けない。
    const mutating = !["GET", "HEAD", "OPTIONS"].includes(req.method);
    const hasOriginEvidence = req.get("sec-fetch-site") || req.get("origin") || req.get("referer");
    if (mutating && !hasOriginEvidence && auth.isAuthenticated(req)) {
        return res.status(403).json({ error: "forbidden" });
    }
    next();
});

// 「アドレスバーで開いた」「リンクをクリックした」など、画面を表示するためのリクエストかどうか
function isPageNavigation(req) {
    if (req.get("sec-fetch-mode") === "navigate") return true; // ブラウザのページ移動
    const dest = req.get("sec-fetch-dest");
    if (dest === "document" || dest === "iframe" || dest === "frame") return true; // iframe 埋め込み
    if (req.method !== "GET" && req.method !== "HEAD") return false;
    if (req.get("x-requested-with") === "XMLHttpRequest") return false; // 古い fetch ライブラリ
    // Sec-Fetch-* を送らない環境(古いブラウザ・bot・curl)は Accept で判断する。
    // "*/*" はページ移動とも API とも取れるので、API 扱い(401)にする
    return /\btext\/html\b/i.test(req.get("accept") || "");
}

// ① ログイン確認: 上の express.static が返す public 配下のファイルと /login だけは、ログインなしで使える。
//    それ以外はすべてログインが必要で、未ログインなら /login へ飛ばす。
app.use((req, res, next) => {
    if (isPublicPath(req.path)) return next();
    if (auth.isAuthenticated(req)) return next();

    // リダイレクトや 401 をブラウザ/CDN にキャッシュさせない
    res.set("Cache-Control", "no-store");

    // 画面内の通信(fetch・画像・API)には 401 を返す (リダイレクトすると HTML が返って JSON 解析で壊れるため)
    if (!isPageNavigation(req)) return res.status(401).json({ error: "login required" });

    // ページを見ようとしている場合は /login へ (ログイン画面側は一切変更しない)
    res.redirect(302, "/login");
});

// 最初の1回だけ、アンケート(/form)を見せる。ログインの確認より後ろに置くこと
// ログイン画面など、ログインなしで開くページは対象にしない(対象にすると、ログイン画面と行き来し続ける)
app.use(require("./server/first-form.js")((req) => !isPublicPath(req.path) && isPageNavigation(req)));

app.get('/', (req, res) => {
  if (req.query.r === 'y') {
    res.render("home/index");
  } else {
    res.redirect('/wkt');
  }
});

app.get('/app', (req, res) => {
  res.render("app/list");
});

app.use("/wkt", require("./routes/wakametube"));
app.use("/game", require("./routes/game"));
app.use("/tools", require("./routes/tools"));
app.use("/other", require("./routes/other"));
app.use("/api", require("./routes/api-hub"));
app.use("/wakams", require("./routes/music"));
app.use("/blog", require("./routes/blog"));
// チャット。CHAT_ADMIN_PASSWORD などが揃っているときだけ開く(揃っていなければ「準備中」)。ホームのカードも、開いているときだけ出す
app.use("/chat", require("./routes/chat"));
app.locals.chatOpen = require("./server/chat/index.js").get().closed === null;

app.get('/login', (req, res) => {
    res.render('home/login');
});

// パスワードをサーバー側で照合し、成功したら署名付きのセッションCookieを発行する
app.post('/login', (req, res) => {
    res.set("Cache-Control", "no-store");
    // 別サイトからの送信は受け付けない (/login は公開パスのため、ここで確認する)
    if (isCrossSite(req)) return res.status(403).json({ error: "forbidden" });
    if (!auth.isConfigured()) return res.status(503).json({ error: "login not configured" });
    // まちがえすぎている回線は、正しい認証コードでも、時間がたつまで受け付けない(総当たり対策)
    const loginKey = req.ip || "unknown";
    const limit = loginLimiter.check(loginKey);
    if (limit.blocked) {
        res.set("Retry-After", String(limit.retryAfterSec));
        return res.status(429).json({ error: "too many attempts", retryAfterSec: limit.retryAfterSec });
    }
    // 認証コードのほかに、管理人パスワード(CHAT_ADMIN_PASSWORD)でも入れる。そのときは管理人の目印も返す
    const password = req.body && req.body.password;
    const siteOk = auth.checkPassword(password);
    const admin = siteOk ? null : require("./server/chat/index.js").get().chat.adminSession(password);
    if (!siteOk && !admin) {
        loginLimiter.fail(loginKey);
        return res.status(401).json({ error: "invalid password" });
    }
    loginLimiter.success(loginKey);
    auth.issueSession(req, res);
    res.json(admin ? { ok: true, admin } : { ok: true });
});

app.post('/logout', (req, res) => {
    res.set("Cache-Control", "no-store");
    auth.endSession(req, res);
    res.json({ ok: true });
});

app.get('/watch', (req, res) => {
  const videoId = req.query.v;
  if (videoId) {
    res.redirect(`/wkt/watch/${videoId}`);
  } else {
    res.redirect(`/wkt/trend`);
  }
});
app.get('/channel/:id', (req, res) => {
  const id = req.params.id;
    res.redirect(`/wkt/c/${encodeURIComponent(id)}`);
});
app.get('/channel/:id/join', (req, res) => {
  const id = req.params.id;
  res.redirect(`/wkt/c/${encodeURIComponent(id)}`);
});
app.get('/hashtag/:des', (req, res) => {
  const des = req.params.des;
  res.redirect(`/wkt/s?q=${encodeURIComponent(des)}`);
});

app.use("/sandbox", require("./routes/sandbox"));

app.use((req, res) => {
  res.status(404).render("error.ejs", {
    title: "404 Not found",
    content: "そのページは存在しません。",
  });
});

// 最後の砦のエラーハンドラー。
// これが無いと、描画エラーなどのときに Express の標準画面が出て、スタックトレース
// (サーバー内のファイルパスなど) がそのままブラウザに表示されてしまう。
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  console.error("Unhandled route error:", req.method, req.originalUrl, err);

  const missingView = /^Failed to lookup view/.test((err && err.message) || "");
  const status = missingView
    ? 404
    : (err && err.status >= 400 && err.status < 600 ? err.status : 500);
  const title = status === 404 ? "404 Not found" : status >= 500 ? "Sorry. Something went wrong" : "リクエストエラー";
  const content = status === 404
    ? "そのページは存在しません。"
    : status >= 500 ? "サーバーでエラーが発生しました。時間をおいて試してください。" : "リクエストを処理できませんでした。";

  res.status(status).render("error.ejs", { title, content }, (renderErr, html) => {
    if (renderErr) return res.type("text/plain; charset=utf-8").send(`${status} ${title}`);
    res.send(html);
  });
});

app.on("error", console.error);

// 起動と同時にYouTubeクライアントの準備を始めておく(ここでは待たない)。
// アクセスが来たときは server/youtube.js 側が「準備が終わるまで待つ」ので、
// 準備中のアクセスで失敗することはない。
function warmUpYouTube() {
  serverYt.getClient()
    .then(() => console.log("YouTube client initialized successfully"))
    .catch((e) => {
      console.error("YouTube client initialization failed:", e.message, "cause:", e.cause);
      if (require.main === module) {
        // 常駐サーバー(Render/Railwayなど)では、30秒後に準備をやり直す
        console.log("Retrying YouTube client initialization in 30s...");
        setTimeout(warmUpYouTube, 30000);
      }
      // サーバーレス(Vercel/Netlify)では、次のアクセス時に自動でやり直される
    });
}

process.on("unhandledRejection", console.error);
warmUpYouTube();

module.exports = app;

if (require.main === module) {
  const PORT = process.env.PORT || 5000;
  // 必須の環境変数が足りないと、ログインできずサイトに入れない。気づけるよう、起動のときにはっきり知らせる
  if (!auth.isConfigured()) {
    console.warn("[auth] 環境変数 SESSION_SECRET(32文字以上のランダムな文字列) と LOGIN_PASSWORD(認証コード) の両方が必要です。デプロイ先の「環境変数」に追加して、再デプロイしてください。");
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on ${PORT}`);
  });
}
