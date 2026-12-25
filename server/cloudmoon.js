"use strict";

// CloudMoon (https://web.cloudmoonapp.com) を /cloudmoon 配下でそのまま動かすためのリバースプロキシ。
//
// 本家は SvelteKit 製で、CSS/JS を /_app/... から読み込み、クライアント側ルーターも
// 「/」を基準に URL を組み立てる。単純にプロキシするだけだと CSS/JS が 404 になり、
// 生の HTML がそのまま表示されてしまう（以前そうなっていた）。
//
// そこでここでは:
//   1. HTML 内の絶対パス（href/src/srcset など）を /cloudmoon 付きに書き換える
//   2. SvelteKit 起動スクリプトの base を "/cloudmoon" に書き換える
//   3. JS 内の Vite 先読み依存（"/_app/..."）や画像パス、location.href 代入を書き換える
//   4. クライアント側で生成されるリンクを /cloudmoon 配下に寄せる小さなシムを注入する
//   5. リダイレクトの Location ヘッダーを /cloudmoon 付きに書き換える
// ことで、本家と同じ見た目・挙動のままサブパス配信する。
//
// 調査メモ（同じことをしている他実装）:
//   - sriail/Cloudmoon-InPlay … Cloudflare Worker で HTML に広告ブロックや
//     /run-site 遷移フックを注入する方式。HTML へのスクリプト注入の参考。
//   - suusuooooojp/cloudmoon-render … FastAPI 製リバースプロキシ。JS を変換して
//     API ホスト差し替えや SvelteKit の locale 判定（prefix が lang と誤認される問題）
//     を補正している。HTML/JS をバッファして変換する構成の参考。
//   - xenonsan/cloudmoon-unlimited … Node 製プロキシ。JS レスポンスへ mod.js を
//     注入し、COS のアセット URL を書き換える方式。
// 本実装は上記の「HTML/JS をバッファして変換する」考え方を、既存 Express アプリの
// サブパス（/cloudmoon）配信向けに最小構成で適用したもの。
//
// /run-site（ゲーム実行ページ）は本家ではルート直下 /run-site/... にあり、
// こちらもルート直下にマウントしているのでパスの書き換えは不要。
// 以前は web.runsite.io へ飛ばしていたが現在は接続できず動かないため、
// web.cloudmoonapp.com の /run-site へ転送する。

const express = require("express");
const https = require("https");
const zlib = require("zlib");

const UPSTREAM_ORIGIN = "https://web.cloudmoonapp.com";
const UPSTREAM_HOST = "web.cloudmoonapp.com";
const PREFIX = "/cloudmoon";
const RUNSITE_PREFIX = "/run-site";
const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

// 広告枠（本家 Worker 版で隠していた .a-div-*）だけを非表示にする小さな CSS。
// 本家のレイアウトやゲーム起動には手を入れない。
const AD_BLOCK_CSS =
  '<style id="cm-ad-blocker-css">' +
  ".a-div-horizontal,.a-div-vertical,.a-div-placeholder,.a-div-box{" +
  "display:none!important;visibility:hidden!important;opacity:0!important;" +
  "pointer-events:none!important;position:absolute!important;width:0!important;" +
  "height:0!important;overflow:hidden!important}" +
  "</style>";

// href="/..." のようなルート相対の属性値を書き換えるための正規表現。
const URL_ATTR_RE =
  /(\s(?:href|src|poster|action|data-src|data-href|formaction)\s*=\s*)(["'])(\/(?!\/)[^"']*)\2/gi;

/**
 * ルート相対 URL に prefix を付ける。すでに prefix 付きならそのまま返す。
 * prefix が空（/run-site 用）なら何もしない。
 */
function prefixRootRelative(url, prefix) {
  if (!prefix || typeof url !== "string") return url;
  if (!url.startsWith("/") || url.startsWith("//")) return url;
  if (url === prefix || url.startsWith(prefix + "/")) return url;
  return prefix + url;
}

/**
 * 上流の Location ヘッダーを /cloudmoon 配下のパスに直す。
 * 例: https://web.cloudmoonapp.com/ja/list -> /cloudmoon/ja/list
 *     /ja/ -> /cloudmoon/ja/
 * 外部サイトへのリダイレクトはそのまま。
 */
function rewriteLocation(location, prefix) {
  if (!prefix || typeof location !== "string" || !location) return location;
  let loc = location;
  if (loc.startsWith(UPSTREAM_ORIGIN)) {
    loc = loc.slice(UPSTREAM_ORIGIN.length) || "/";
  } else if (loc.startsWith("//" + UPSTREAM_HOST)) {
    loc = loc.slice(("//" + UPSTREAM_HOST).length) || "/";
  }
  if (loc.startsWith("/") && !loc.startsWith("//")) {
    return prefixRootRelative(loc, prefix);
  }
  return location;
}

/**
 * 上流の Set-Cookie から Domain= を削除する。
 * Domain=.cloudmoonapp.com が残っていると localhost では保存されないため。
 */
function rewriteSetCookie(cookie) {
  if (typeof cookie !== "string") return cookie;
  return cookie.replace(/;\s*Domain=[^;]*/gi, "");
}

/**
 * 圧縮されたレスポンスボディを展開する（通常は accept-encoding を外して
 * 上流に送るので identity で返ってくるが、念のため対応）。
 */
function decodeBody(buf, encoding) {
  const enc = String(encoding || "").toLowerCase();
  if (!enc) return buf;
  try {
    if (enc.includes("br")) return zlib.brotliDecompressSync(buf);
    if (enc.includes("gzip")) return zlib.gunzipSync(buf);
    if (enc.includes("deflate")) return zlib.inflateSync(buf);
  } catch (err) {
    console.error("[cloudmoon] body decode failed:", err.message);
  }
  return buf;
}

/**
 * クライアント側で動的に作られる <a href="/..."> や window.open("/...") を
 * /cloudmoon 配下へ寄せるための小さなシム。
 *
 * SvelteKit の base を "/cloudmoon" にすると、ルーター自身は /cloudmoon/... を
 * 正しく解釈するが、アプリの JS がテンプレート内で組み立てるリンクは
 * 本家がルート配信前提のため "/ja/..." のような素のパスになる。
 * そのままだと base 外と判定されてフルリロード（しかも 404）になるので、
 * クリック直前と DOM 追加時に href を補正する。
 */
function buildClientShim(prefix) {
  return `<script id="cm-subpath-shim">
(function () {
  var PREFIX = ${JSON.stringify(prefix)};
  function fixUrl(u) {
    if (typeof u !== "string" || !u) return u;
    if (u.charAt(0) !== "/" || u.charAt(1) === "/" || u.charAt(1) === "\\\\") return u;
    if (u === PREFIX || u.indexOf(PREFIX + "/") === 0) return u;
    return PREFIX + u;
  }
  function fixAnchor(a) {
    if (!a || !a.getAttribute) return;
    var h = a.getAttribute("href");
    if (!h) return;
    var fixed = fixUrl(h);
    if (fixed !== h) a.setAttribute("href", fixed);
  }
  document.addEventListener("click", function (e) {
    var t = e.target;
    while (t && t !== document) {
      if (t.tagName === "A" || t.tagName === "AREA") { fixAnchor(t); break; }
      t = t.parentNode;
    }
  }, true);
  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.tagName === "A" || root.tagName === "AREA") fixAnchor(root);
    if (root.querySelectorAll) {
      var list = root.querySelectorAll('a[href^="/"], area[href^="/"]');
      for (var i = 0; i < list.length; i++) fixAnchor(list[i]);
    }
  }
  try {
    var mo = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var r = records[i];
        if (r.type === "attributes") { fixAnchor(r.target); continue; }
        for (var j = 0; j < r.addedNodes.length; j++) scan(r.addedNodes[j]);
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] });
  } catch (e) {}
  try {
    var origOpen = window.open;
    if (typeof origOpen === "function") {
      window.open = function (url) {
        var args = Array.prototype.slice.call(arguments);
        if (typeof url === "string") args[0] = fixUrl(url);
        return origOpen.apply(window, args);
      };
    }
  } catch (e) {}
  scan(document.documentElement);
})();
</script>`;
}

/**
 * JS を /cloudmoon サブパスで動くように書き換える。
 *
 * 本家の JS には Vite が埋め込んだ先読み依存配列が
 *   ["/_app/immutable/nodes/....js", ...]
 * のようなルート絶対パスで入っており、SvelteKit の base を書き換えても
 * ここだけは /_app/... を取りに行って 404 になる（実際にブラウザで確認済み）。
 * そのため JS レスポンスもバッファして必要な箇所だけ書き換える。
 */
function rewriteJs(js, prefix = PREFIX) {
  if (!prefix || typeof js !== "string" || !js) return js;

  // 1) クォート直後の "/_app/..." を /cloudmoon/_app/... に。
  //    `${base}/_app/version.json` のようにテンプレート式で既に base が付くものは
  //    直前がクォートではないので触らない。
  js = js.replace(/(["'`])\/_app\//g, `$1${prefix}/_app/`);

  // 2) 静的な画像パス "/images/..." を /cloudmoon/images/... に
  js = js.replace(/(["'`])\/images\//g, `$1${prefix}/images/`);

  // 3) 言語切替やロゴクリックで使われる location.href 代入。
  //    これらはクリックイベントではなく直接代入なのでシムでは拾えない。
  //    例: location.href="/"            -> location.href="/cloudmoon/"
  //        location.href=`/${lang}/`    -> location.href=`/cloudmoon/${lang}/`
  js = js.replace(
    /((?:window\.)?location\.href\s*=\s*)(["'])\/\2/g,
    (m, head, q) => `${head}${q}${prefix}/${q}`
  );
  js = js.replace(
    /((?:window\.)?location\.href\s*=\s*)(`)\/\$\{/g,
    (m, head, q) => `${head}${q}${prefix}/\${`
  );

  return js;
}

/**
 * HTML を /cloudmoon サブパスで動くように書き換える。
 */
function rewriteHtml(html, prefix = PREFIX) {
  if (!prefix || typeof html !== "string" || !html) return html;

  // 1) href="/..." / src="/..." など（href="//..." は外部なので触らない）
  html = html.replace(URL_ATTR_RE, (m, pre, q, url) => {
    const rewritten = prefixRootRelative(url, prefix);
    return rewritten === url ? m : pre + q + rewritten + q;
  });

  // 2) srcset="a.png 1x, /b.png 2x"
  html = html.replace(/(\ssrcset\s*=\s*)(["'])([^"']*)\2/gi, (m, pre, q, value) => {
    const rewritten = value
      .split(",")
      .map((part) => {
        const trimmed = part.trim();
        if (!trimmed) return part;
        const sp = trimmed.search(/\s/);
        const url = sp === -1 ? trimmed : trimmed.slice(0, sp);
        const desc = sp === -1 ? "" : trimmed.slice(sp);
        return prefixRootRelative(url, prefix) + desc;
      })
      .join(", ");
    return pre + q + rewritten + q;
  });

  // 3) SvelteKit の起動スクリプトの base / assets をサブパスに合わせる。
  //    例: __sveltekit_1sl5ieo = { base: "" }; -> { base: "/cloudmoon" };
  //    これをやらないとクライアント側ルーターや動的 import が
  //    /ja/... や /_app/... を直接取りに行って 404 になる。
  html = html.replace(/(__sveltekit_\w+\s*=\s*\{)([\s\S]*?)(\})/g, (m, head, body, tail) => {
    let b = body.replace(
      /\bbase\s*:\s*["'][^"']*["']/,
      `base: "${prefix}"`
    );
    if (/\bassets\s*:\s*["'][^"']*["']/.test(b)) {
      b = b.replace(/\bassets\s*:\s*["'][^"']*["']/, `assets: "${prefix}"`);
    }
    return head + b + tail;
  });

  // 4) 起動スクリプト内の import("/_app/...") を /cloudmoon/_app/... に
  html = html.replace(/(["'])\/_app\//g, `$1${prefix}/_app/`);

  // 5) 先読み（hover/tap/viewport/eager）を無効化。
  //    本家でも重い先読みを止めている例があり（suusuooooojp/cloudmoon-render）、
  //    サブパス変換中のリンクを先読みして 404 を量産するのを防ぐ。
  html = html.replace(
    /(data-sveltekit-preload-(?:data|code)\s*=\s*)(["'])(?:hover|tap|viewport|eager)\2/gi,
    "$1$2off$2"
  );

  // 6) 広告枠非表示 CSS とサブパス補正シムを </head> 直前に注入
  if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, AD_BLOCK_CSS + buildClientShim(prefix) + "</head>");
  } else {
    html = AD_BLOCK_CSS + buildClientShim(prefix) + html;
  }

  return html;
}

/**
 * ブラウザから上流へ送るリクエストヘッダーを作る。
 */
function buildUpstreamHeaders(req) {
  const headers = Object.assign({}, req.headers);

  // 上流には非圧縮で返してもらう（HTML を書き換えるため）
  delete headers["accept-encoding"];
  delete headers["host"];
  delete headers["connection"];
  delete headers["upgrade"];
  delete headers["proxy-connection"];
  delete headers["keep-alive"];

  headers["accept-language"] = headers["accept-language"] || "ja,en-US;q=0.9,en;q=0.8";
  headers["user-agent"] = headers["user-agent"] || DEFAULT_UA;

  // Origin / Referer が localhost のままだと弾かれることがあるので上流に合わせる
  try {
    const host = req.get("host");
    if (host) {
      const localOrigin = `${req.protocol}://${host}`;
      if (headers.origin) headers.origin = String(headers.origin).replace(localOrigin, UPSTREAM_ORIGIN);
      if (headers.referer) headers.referer = String(headers.referer).replace(localOrigin, UPSTREAM_ORIGIN);
    }
  } catch (err) {
    // ヘッダー変換に失敗してもプロキシ自体は続行する
  }

  return headers;
}

/**
 * CloudMoon 本家へリクエストを転送する。
 *
 * @param {object} req Express リクエスト（req.url はマウントされたサブルーター基準のパス）
 * @param {object} res Express レスポンス
 * @param {{ prefix: string, upstreamPathPrefix?: string, rewriteBody?: boolean }} opts
 *   prefix: Location ヘッダーや HTML に付けるサブパス（/cloudmoon など。空なら無変換）
 *   upstreamPathPrefix: 上流に送るときの先頭パス（/run-site など）
 *   rewriteBody: HTML を書き換えるかどうか
 */
function proxyToCloudMoon(req, res, opts) {
  const prefix = opts.prefix || "";
  const upstreamPathPrefix = opts.upstreamPathPrefix || "";
  const rewriteBody = opts.rewriteBody === true;

  let relPath = req.url || "/";
  if (!relPath.startsWith("/")) relPath = "/" + relPath;
  const upstreamPath = upstreamPathPrefix + relPath;

  const headers = buildUpstreamHeaders(req);

  // bodyParser に消費された POST ボディを復元して送る
  let bodyBuf = null;
  if (req._body) {
    if (Buffer.isBuffer(req.body)) bodyBuf = req.body;
    else if (typeof req.body === "string") bodyBuf = Buffer.from(req.body);
    else if (req.body && typeof req.body === "object") {
      const ct = String(req.headers["content-type"] || "");
      if (ct.includes("application/x-www-form-urlencoded")) {
        bodyBuf = Buffer.from(new URLSearchParams(req.body).toString());
      } else {
        bodyBuf = Buffer.from(JSON.stringify(req.body));
      }
    } else {
      bodyBuf = Buffer.alloc(0);
    }
    headers["content-length"] = String(bodyBuf.length);
    delete headers["transfer-encoding"];
  }

  const upstreamReq = https.request(
    {
      protocol: "https:",
      hostname: UPSTREAM_HOST,
      port: 443,
      method: req.method,
      path: upstreamPath,
      headers,
    },
    (upstreamRes) => {
      const status = upstreamRes.statusCode || 502;
      const outHeaders = Object.assign({}, upstreamRes.headers);

      // ホップバイホップヘッダーや邪魔なヘッダーを削除
      delete outHeaders["connection"];
      delete outHeaders["keep-alive"];
      delete outHeaders["transfer-encoding"];
      delete outHeaders["content-security-policy"];
      delete outHeaders["x-frame-options"];
      delete outHeaders["frame-options"];

      if (outHeaders.location) {
        outHeaders.location = rewriteLocation(outHeaders.location, prefix);
      }
      if (outHeaders["set-cookie"]) {
        outHeaders["set-cookie"] = [].concat(outHeaders["set-cookie"]).map(rewriteSetCookie);
      }

      // ログイン必須サイト扱いなので public キャッシュにはしない。
      // HTML と JS は本文を変換しているため、ブラウザに古い変換結果が残らないよう
      // no-store にする（変換ロジックを更新しても次回アクセスで必ず再取得される）。
      const contentType = String(outHeaders["content-type"] || "");
      const isHtml = /text\/html/i.test(contentType);
      const isJs =
        /(?:java|ecma)script/i.test(contentType) ||
        /\.m?js(?:$|\?)/i.test(relPath);
      // 上流の Link ヘッダーにはルート相対の modulepreload（</_app/...>）が大量に入っており、
      // そのままだとブラウザが /cloudmoon 無しの URL を先読みして 404 になる。
      // HTML 内にも同じ modulepreload リンクがあるので、HTML 書換時は Link ヘッダーを落とす。
      if (isHtml && rewriteBody) {
        delete outHeaders["link"];
      }
      if (isHtml || isJs) {
        outHeaders["cache-control"] = "private, no-store";
        delete outHeaders["etag"];
        delete outHeaders["last-modified"];
      } else if (outHeaders["cache-control"]) {
        outHeaders["cache-control"] = String(outHeaders["cache-control"]).replace(/\bpublic\b/i, "private");
      }

      if ((isHtml || isJs) && rewriteBody && req.method !== "HEAD") {
        const chunks = [];
        upstreamRes.on("data", (c) => chunks.push(c));
        upstreamRes.on("error", (err) => {
          console.error("[cloudmoon] upstream response error:", err.message);
          if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
          try {
            res.end();
          } catch (e) {
            /* noop */
          }
        });
        upstreamRes.on("end", () => {
          try {
            let buf = Buffer.concat(chunks);
            buf = decodeBody(buf, outHeaders["content-encoding"]);
            delete outHeaders["content-encoding"];
            const body = isHtml
              ? rewriteHtml(buf.toString("utf8"), prefix)
              : rewriteJs(buf.toString("utf8"), prefix);
            const out = Buffer.from(body, "utf8");
            outHeaders["content-length"] = String(out.length);
            res.writeHead(status, outHeaders);
            res.end(out);
          } catch (err) {
            console.error("[cloudmoon] body rewrite error:", err.message);
            if (!res.headersSent) {
              res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
            }
            try {
              res.end("CloudMoon rewrite error");
            } catch (e) {
              /* noop */
            }
          }
        });
        return;
      }

      if ((isHtml || isJs) && req.method === "HEAD") {
        delete outHeaders["content-length"];
        res.writeHead(status, outHeaders);
        res.end();
        upstreamRes.resume();
        return;
      }

      res.writeHead(status, outHeaders);
      upstreamRes.pipe(res);
      upstreamRes.on("error", (err) => {
        console.error("[cloudmoon] upstream pipe error:", err.message);
        try {
          res.end();
        } catch (e) {
          /* noop */
        }
      });
    }
  );

  upstreamReq.setTimeout(30000, () => {
    upstreamReq.destroy(new Error("upstream timeout"));
  });

  upstreamReq.on("error", (err) => {
    console.error("[cloudmoon] upstream error:", req.method, upstreamPath, err.message);
    if (!res.headersSent) {
      res.status(502).json({ ok: false, error: "cloudmoon upstream error: " + err.message });
    } else {
      try {
        res.end();
      } catch (e) {
        /* noop */
      }
    }
  });

  req.on("aborted", () => upstreamReq.destroy());

  if (bodyBuf !== null) {
    upstreamReq.end(bodyBuf);
  } else {
    req.pipe(upstreamReq);
  }
}

// ---------------------------------------------------------------------------
// /cloudmoon ルーター
// ---------------------------------------------------------------------------
const router = express.Router();

router.get("/health", (req, res) => {
  res.json({ ok: true, service: "cloudmoon" });
});

// /cloudmoon や /cloudmoon/ は日本語トップへ（本家の / と同じ遷移先）
router.get("/", (req, res) => {
  res.redirect(302, PREFIX + "/ja/");
});

// それ以外はすべて本家へ転送（HTML はサブパス用に書き換え）
router.use((req, res) => {
  proxyToCloudMoon(req, res, { prefix: PREFIX, upstreamPathPrefix: "", rewriteBody: true });
});

// ルーター内エラー
router.use((err, req, res, next) => {
  console.error("[cloudmoon] router error:", err && err.message ? err.message : err);
  if (res.headersSent) return next(err);
  res.status(500).json({ ok: false, error: "cloudmoon router error" });
});

// ---------------------------------------------------------------------------
// /run-site ルーター（ゲーム実行ページ）
// 本家の https://web.cloudmoonapp.com/run-site/... をそのまま転送する。
// 先頭の /run-site はマウント時に取り除かれるので upstreamPathPrefix で戻す。
// ---------------------------------------------------------------------------
const runSiteRouter = express.Router();

runSiteRouter.use((req, res) => {
  proxyToCloudMoon(req, res, { prefix: "", upstreamPathPrefix: RUNSITE_PREFIX, rewriteBody: false });
});

runSiteRouter.use((err, req, res, next) => {
  console.error("[cloudmoon] run-site router error:", err && err.message ? err.message : err);
  if (res.headersSent) return next(err);
  res.status(500).json({ ok: false, error: "runsite router error" });
});

module.exports = {
  router,
  runSiteRouter,
  // テスト用に変換関数も公開しておく
  rewriteHtml,
  rewriteJs,
  rewriteLocation,
  prefixRootRelative,
};
