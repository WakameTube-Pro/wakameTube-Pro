const wrap = require("../server/async-handler.js");
const express = require("express");
const router = express.Router();
const fs = require("fs");
const path = require("path");
const ytsr = require("ytsr");
const serverYt = require("../server/youtube.js");

const limit = process.env.LIMIT || 50;

// 検索ページは10ページまで(server/youtube.js の MAX_SEARCH_PAGES と同じ値)
const pageOf = (q) => Math.min(Math.max(1, Math.floor(Number(q.p)) || 1), 10);

router.use("/watch", require("../controllers/tube/getvideo"));
router.use("/w", require("../controllers/tube/getvideo"));
router.use("/live", require("../controllers/tube/live"));
router.use("/yt", require("../controllers/tube/youtube"));
router.use("/shorts", require("../controllers/tube/shorts"));

// 更新確認(ホーム下部の「更新確認用: 日付 (最新版 / 更新あり)」)の比較先: わかめtube Pro 自身のリポジトリ(main)の version.json。
// (ver.1.8.4 までは、Plus のリポジトリの version.json と比べていた。Plus は開発が続いていて、Plus が更新されると
//  Pro が何も変わっていなくても「更新あり」と出てしまうため、ver.1.8.5 で Pro 自身のものに変えた)
// Pro を更新するたびに、このリポジトリの version.json の日付を、その日(YYYY.MM.DD)に上げること。
const REMOTE_VERSION_URL =
  "https://raw.githubusercontent.com/WakameTube-Pro/wakameTube-Pro/refs/heads/main/version.json";

function getLocalVersion() {
  try {
    const versionPath = path.join(__dirname, "../version.json");
    const versionData = JSON.parse(fs.readFileSync(versionPath, "utf8"));
    return versionData.version || "unknown";
  } catch (err) {
    console.error("version.json の読み込みに失敗:", err);
    return "unknown";
  }
}

// わかめtube Pro のバージョン (ver.a.b.c = セマンティックバージョニング)。package.json の version を表示に使う。
//   a(メジャー): 互換性がなくなる大きな変更 / b(マイナー): 互換性を保った新機能 / c(パッチ): 不具合修正・軽微な改善
// ※ version.json (日付)は、Pro のリポジトリ(main)上の最新版との比較(更新確認)専用なので、こちらとは別に管理する
function getAppVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "../package.json"), "utf8"));
    return /^\d+\.\d+\.\d+$/.test(String(pkg.version)) ? String(pkg.version) : "unknown";
  } catch (err) {
    return "unknown";
  }
}

// 最新版の確認結果は一定時間使い回す。以前はトップを開くたびにGitHubへ問い合わせていて、
// GitHub が遅いとトップページまで遅く(最悪は固まって)なっていた。
const VERSION_CACHE_MS = 10 * 60 * 1000;   // 成功: 10分
const VERSION_FAIL_MS = 60 * 1000;         // 失敗: 1分は再試行しない
let versionCache = { value: null, expires: 0, promise: null };

async function fetchRemoteVersion() {
  const res = await fetch(REMOTE_VERSION_URL, { cache: "no-store", signal: AbortSignal.timeout(3000) });
  if (!res.ok) {
    throw new Error(`Failed to fetch remote version: HTTP ${res.status}`);
  }

  const versionData = await res.json();
  return versionData.version || "unknown";
}

async function getRemoteVersion() {
  if (Date.now() < versionCache.expires) {
    if (versionCache.value === null) throw new Error("remote version unavailable (cached failure)");
    return versionCache.value;
  }
  // 同時に何人が開いても、問い合わせは1回だけ
  if (!versionCache.promise) {
    versionCache.promise = fetchRemoteVersion()
      .then((value) => {
        versionCache = { value, expires: Date.now() + VERSION_CACHE_MS, promise: null };
        return value;
      })
      .catch((err) => {
        versionCache = { value: null, expires: Date.now() + VERSION_FAIL_MS, promise: null };
        throw err;
      });
  }
  return versionCache.promise;
}

router.get("/", wrap(async (req, res) => {
  const version = getLocalVersion();
  const appVersion = getAppVersion();

  try {
    const latestVersion = await getRemoteVersion();
    const isOutdated =
      version !== "unknown" &&
      latestVersion !== "unknown" &&
      version !== latestVersion;

    res.render("tube/home", {
      version,
      appVersion,
      isOutdated
    });
  } catch (err) {
    console.error("最新 version.json の取得に失敗:", err);
    res.render("tube/home", {
      version,
      appVersion,
      isOutdated: false
    });
  }
}));

// ejs を文字列にして返す(描画で失敗したときも、呼び出し側で拾ってフォールバックできるようにする)
function renderToString(res, view, data) {
    return new Promise((resolve, reject) => {
        res.render(view, data, (err, html) => (err ? reject(err) : resolve(html)));
    });
}

// 失敗したとき、同じ検索語・ページ番号のまま別URL(/ss, /pp)へ飛ばす
function fallbackTo(req, res, path) {
    const i = req.url.indexOf("?");
    res.redirect(req.baseUrl + path + (i < 0 ? "" : req.url.slice(i)));
}

// 検索ページ(2ページ目以降もviews/tube/search.ejs のみ)
// 失敗したら /wkt/ss にフォールバックする
router.get("/s", wrap(async (req, res) => {
    // ?q=a&q=b のような配列は受け付けない
    const query = typeof req.query.q === "string" ? req.query.q : "";
    const page = pageOf(req.query);
    // 絞り込み(種類・期間・長さ・並び順)。許可された値だけが残る
    const filters = serverYt.sanitizeSearchFilters(req.query);
    try {
        const searchResult = await serverYt.search(query, page, filters);
        if (searchResult?.results?.length > 0) {
            const html = await renderToString(res, "tube/search.ejs", { res: searchResult, query, page, filters, next: searchResult.next || "" });
            return res.send(html);
        }
    } catch {}
    fallbackTo(req, res, "/ss");
}));

// ytsr の検索ページ(views/tube/opu/search.ejs)
router.get("/ss", wrap(async (req, res) => {
    const query = req.query.q;
    const page = pageOf(req.query);
    try {
        const result = await ytsr(query, { limit, pages: page, gl: "JP", hl: "ja" });
        res.render("tube/opu/search.ejs", { res: result, query, page });
    } catch (error) {
        res.status(500).render("error.ejs", { title: "ytsr Error", content: error });
    }
}));

// 再生リストページ(views/tube/playlist.ejs のみ)
router.get("/p/:id", wrap(async (req, res) => {
  const id = req.params.id;
  try {
    const data = await serverYt.getPlaylist(id);
    if (data?.items?.length > 0) {
      const html = await renderToString(res, "tube/playlist.ejs", { ...data, playlistId: id });
      return res.send(html);
    }
  } catch {}
  res.status(500).render("error.ejs", {
    title: "エラー",
    content: "再生リストの取得に失敗しました。"
  });
}));

// /wkt/pp/:id は /wkt/p/:id へ
router.get("/pp/:id", (req, res) => res.redirect(req.baseUrl + "/p/" + encodeURIComponent(req.params.id)));

router.get("/c/:id/tab/:tabName", wrap(async (req, res) => {
  const { id, tabName } = req.params;
  const sort = req.query.sort || 'newest';
  try {
    const data = await serverYt.getChannelTab(id, tabName, sort);
    res.json(data);
  } catch (err) {
    console.error("Tab fetch failed:", tabName, err);
    res.status(500).json({ items: [], error: err.message });
  }
}));

router.get("/c/:id", wrap(async (req, res) => {
  try {
    const data = await serverYt.getChannel(req.params.id);
    if (!data) {
      return res.status(404).render("error.ejs", {
        title: "チャンネルが見つかりません",
        content: "チャンネル情報を取得できませんでした。"
      });
    }
    res.render("tube/channel.ejs", { ...data, channelId: req.params.id });
  } catch (err) {
    console.error("Failed to fetch channel", req.params.id, err);
    res.status(500).render("error.ejs", {
      title: "Sorry. Something went wrong",
      content: "Failed to fetch channel information:\n" + err.toString()
    });
  }
}));

router.use("/back", require("../controllers/tube/back"));
router.use("/redirect", require("../controllers/tube/redirect"));
router.use("/trend", require("../controllers/tube/trend"));
router.use("/cl", require("../controllers/tube/cl"));

module.exports = router;
