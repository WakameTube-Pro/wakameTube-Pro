// 「保存する」を選んだゲームを、通信できないときに端末から出す
const CACHE = "wkt-games";
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url), page = url.origin === location.origin ? url.pathname.replace(/\/$/, "") : "";
  const key = page === "/game" || page === "/game/games" ? page : req;
  e.respondWith(fetch(req).then(async (res) => {
    const c = await caches.open(CACHE);
    if (res.ok && !res.redirected && (await c.match(key))) await c.put(key, res.clone()); // 保存した分は新しくする
    return res;
  }).catch(async (err) => (await (await caches.open(CACHE)).match(key)) || Promise.reject(err)));
});
