"use strict";
// 急上昇ページ(/wkt/trend)と API フォールバック(/api/youtube-fallback/trending)で
// 共通に使う、急上昇データの取得元。外部インスタンスへ接続するときは safe-url で SSRF を防ぐ。
const axios = require("axios");
const { assertPublicHttpUrl, safeAxiosOptions } = require("./safe-url.js");

const TTL_MS = 10 * 60 * 1000;
const BASE64_URL = "https://raw.githubusercontent.com/ajgpw/youtubedata/refs/heads/main/trend-base64.json";
const SHELL_URL = "https://raw.githubusercontent.com/toka-kun/Education/refs/heads/main/apis/shellTrend.json";
const INSTANCES_URL = "https://raw.githubusercontent.com/toka-kun/Education/refs/heads/main/apis/Invidious/yes.json";

const EMPTY = { topVideos_base64: {}, topVideos_shell: [], topVideos_inv: [] };

function createTrendSource({ http = axios, now = Date.now, ttlMs = TTL_MS } = {}) {
  let cache = null;
  let inflight = null;

  async function safeGetJson(url, opts = {}) {
    assertPublicHttpUrl(url);
    const r = await http.get(url, safeAxiosOptions({ timeout: 8000, ...opts }));
    return typeof r.data === "string" ? JSON.parse(r.data) : r.data;
  }

  async function fetchLive(instances) {
    if (!Array.isArray(instances)) return [];
    // 無限に近いインスタンス list を順に待たせない。既定のページ表示に必要な
    // データが取れれば十分なので、先頭5件だけを試す。
    for (const instance of instances.slice(0, 5)) {
      let baseUrl = typeof instance === "string" ? instance :
        (Array.isArray(instance) ? instance[0] : (instance && (instance.uri || instance.domain) || ""));
      if (!baseUrl) continue;
      if (!/^https?:\/\//i.test(baseUrl)) baseUrl = "https://" + baseUrl;
      try {
        const u = assertPublicHttpUrl(baseUrl.replace(/\/+$/, ""));
        if (u.protocol !== "https:" || u.username || u.password) continue;
        u.search = "";
        u.hash = "";
        const base = u.href.replace(/\/+$/, "");
        const data = await safeGetJson(`${base}/api/v1/trending?type=Livestreams&region=JP`, { timeout: 5000 });
        if (Array.isArray(data) && data.length) return data;
      } catch (e) {
        continue;
      }
    }
    return [];
  }

  async function fetchFresh() {
    const [base64Result, shellResult, instanceResult] = await Promise.allSettled([
      safeGetJson(BASE64_URL).then((d) => (d && typeof d === "object" ? d : {})),
      safeGetJson(SHELL_URL).then((d) => (Array.isArray(d) ? d : [])),
      safeGetJson(INSTANCES_URL).then((list) => fetchLive(list)),
    ]);
    return {
      topVideos_base64: base64Result.status === "fulfilled" ? base64Result.value : {},
      topVideos_shell: shellResult.status === "fulfilled" ? shellResult.value : [],
      topVideos_inv: instanceResult.status === "fulfilled" ? instanceResult.value : [],
    };
  }

  async function get() {
    if (cache && now() - cache.at < ttlMs) return cache.data;
    if (!inflight) {
      inflight = fetchFresh()
        .then((data) => { cache = { at: now(), data }; return data; })
        .catch((e) => {
          console.error("[trend] 取得に失敗:", e && e.message ? e.message : e);
          return cache ? cache.data : EMPTY;
        })
        .finally(() => { inflight = null; });
    }
    return inflight;
  }

  return { get, EMPTY };
}

const shared = createTrendSource();
module.exports = {
  createTrendSource,
  get: () => shared.get(),
  EMPTY,
  BASE64_URL,
  SHELL_URL,
  INSTANCES_URL,
};
