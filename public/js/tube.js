// ===== 共通ヘッダー(☰・サイト名・検索欄) =====
// 使い方: ページの header タグ一式の代わりに、同じ場所へ script タグを1つ置き、中身を wktHeader() だけにする
//   検索語があるページは、そのタグに属性 data-q を付けて、ejs の検索語(<%= ... %>)を入れる
//   動画ページは、属性 data-tool を付ける(ヘッダーの右端に、「ツール」ボタンが付く)
// 検索語は ejs が HTML エスケープして属性に入れるので、script の中身には書かない(書くと危ない)
// ☰ とサイト名は、このあとのサイドバーの処理が、左の枠(wkt-hdr-left)に足す
window.wktHeader = function () {
    const s = document.currentScript;
    if (!s) return;
    const tool = s.hasAttribute("data-tool");
    s.insertAdjacentHTML("beforebegin", `<header class="wkt-hdr">
        <div class="wkt-hdr-left"></div>
        <form action="/wkt/s" method="get" class="relative" id="searchForm">
            <input type="text" name="q" id="searchbox" placeholder="検索" required pattern=".*[^ &#12288;].*" title="空白だけでは検索できません" aria-label="検索" class="searchbox w-full bg-gray-700 text-white" style="height:2.5rem;padding:0 5.25rem 0 1rem;border-radius:9999px">
            <button type="button" id="clearBtn" aria-label="検索欄を消す" class="absolute top-1/2 -translate-y-1/2 flex items-center justify-center h-6 w-6 rounded-full hover:bg-gray-400 text-white text-lg leading-none hidden" style="right:2.75rem">×</button>
            <button type="submit" class="wkt-search-btn" aria-label="検索"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg></button>
        </form>
        <div class="wkt-hdr-right"><span data-wkt-theme-slot></span>${tool ? `<button id="toggleToolbar" type="button" class="wkt-tool-btn" aria-controls="toolbar" title="この動画のツール(サムネのダウンロード・ほかのサイトで視聴)"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z"/></svg><span>ツール</span></button>` : ""}</div>
    </header>`);
    if (window.wktTheme) window.wktTheme.fill();
    const box = document.getElementById("searchbox"), clear = document.getElementById("clearBtn");
    box.value = s.dataset.q || "";
    const sync = () => { clear.style.display = box.value ? "block" : "none"; };
    box.addEventListener("input", sync);
    clear.addEventListener("click", () => { box.value = ""; box.focus(); sync(); });
    sync();
};

// ===== 左サイドバー(広い画面: ヘッダーの下に常に出す。☰ で「広い」と「細い帯」を切り替える / 狭い画面: ☰ で上に重ねて出す) =====
// jQuery に頼らない。ヘッダー(header)を見つけて、☰ とサイト名を足す。ヘッダーを作り替えたらここも見直す
(function () {
    const root = document.documentElement;
    const path = location.pathname.replace(/\/+$/, "") || "/";
    const isVideo = /^\/wkt\/(watch|w|yt)(\/|$)/.test(path);
    // ホームと動画ページは、もともとヘッダーがページと一緒に流れていた。他のページと同じ「固定」にして、本文を下げる
    if (isVideo || path === "/wkt") root.classList.add("wkt-flow");
    // 広い画面での形。"1" = 細い帯(アイコンと小さな文字)、"0" = 広い(アイコンと文字)。決めていなければ、動画ページは細い帯、ほかは広い
    const KEY = "wktNavMini";
    const stored = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
    const save = v => { try { localStorage.setItem(KEY, v); } catch (e) {} };
    const wide = matchMedia("(min-width:1024px)");
    // 本文が描画される前に余白を空けて、がたつきを防ぐ(余白は CSS の min-width で広い画面だけ効く)
    root.classList.add("wkt-pin");
    const s0 = stored();
    if (s0 === "1" || (s0 === null && isVideo)) root.classList.add("wkt-mini");

    const style = document.createElement("style");
    style.textContent = `
:root{--wkt-t:.3s cubic-bezier(.2,0,0,1)}
.wkt-hdr{position:fixed;top:0;left:0;width:100%;height:3.5rem;box-sizing:border-box;z-index:10;display:flex;align-items:center;gap:.75rem;padding:0 1rem 0 .5rem;background:#1f2937;color:#fff}
.wkt-hdr-left{flex:none;display:flex;align-items:center;gap:.25rem}
.wkt-hdr-right{flex:none;margin-left:auto;display:flex;align-items:center;gap:.25rem}
.wkt-hdr form{flex:0 1 50%;min-width:0}
.wkt-search-btn{position:absolute;right:.25rem;top:50%;transform:translateY(-50%);width:2.25rem;height:2.25rem;display:flex;align-items:center;justify-content:center;border:0;border-radius:9999px;background:none;color:#d1d5db;cursor:pointer;padding:0}
.wkt-search-btn:hover{background:#4b5563;color:#fff}
.wkt-hdr .wkt-tool-btn{flex:none;display:inline-flex;align-items:center;gap:.5rem;height:2.5rem;padding:0 1rem;border:0;border-radius:.5rem;background:#2563eb;color:#fff;font-size:.95rem;font-weight:600;cursor:pointer;white-space:nowrap;transition:background-color .2s ease}
.wkt-hdr .wkt-tool-btn:hover{background:#1d4ed8}
.wkt-hdr .wkt-tool-btn:focus-visible{outline:2px solid #fff;outline-offset:2px}
.wkt-brand{flex:none;padding:0 .5rem;color:#fff;font-weight:700;font-size:1.125rem;line-height:1;text-decoration:none;white-space:nowrap}
html.wkt-flow body{padding-top:3.5rem}
#wktMenuBtn{flex:none;width:2.75rem;height:2.75rem;display:flex;align-items:center;justify-content:center;border:0;border-radius:.5rem;background:none;color:#d1d5db;cursor:pointer;padding:0}
#wktMenuBtn:hover,.wkt-nav-x:hover{background:#374151;color:#fff}
#wktNav{position:fixed;left:0;top:0;bottom:0;width:min(80vw,15rem);box-sizing:border-box;z-index:60;background:#1f2937;border-right:1px solid #374151;padding:.5rem 0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;transform:translateX(-100%);transition:transform .2s ease,width var(--wkt-t);word-break:normal}
#wktScrim{position:fixed;inset:0;z-index:59;background:rgba(0,0,0,.6);opacity:0;visibility:hidden;transition:opacity .2s ease,visibility .2s}
html.wkt-open #wktNav{transform:none}
html.wkt-open #wktScrim{opacity:1;visibility:visible}
html.wkt-open{overflow:hidden}
.wkt-nav-head{display:flex;align-items:center;justify-content:space-between;padding:0 .5rem 0 1.25rem;color:#fff;font-weight:600}
.wkt-nav-x{width:2.75rem;height:2.75rem;display:flex;align-items:center;justify-content:center;border:0;border-radius:.5rem;background:none;color:#d1d5db;cursor:pointer;padding:0}
.wkt-nav-link{position:relative;display:block;height:2.75rem;border-radius:0;color:#d1d5db;text-decoration:none;font-size:.95rem}
.wkt-nav-link svg{position:absolute;left:1.25rem;top:50%;width:1.25rem;height:1.25rem;transform:translate(0,-50%)}
.wkt-nav-link span{position:absolute;left:3.25rem;top:50%;width:max-content;max-width:calc(100% - 4rem);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:1.2;transform:translate(0,-50%)}
.wkt-nav-link:hover{background:#374151;color:#fff}
.wkt-nav-link[aria-current=page]{background:#374151;color:#fff;box-shadow:inset 3px 0 0 #3b82f6}
.wkt-nav-sep{height:1px;background:#374151;margin:.5rem 1.25rem}
#wktNav:focus{outline:none}
#wktNav a:focus-visible,#wktNav button:focus-visible,#wktMenuBtn:focus-visible,.wkt-search-btn:focus-visible{outline:2px solid #60a5fa;outline-offset:-2px}
@media (max-width:639px){
  .wkt-hdr{gap:.5rem;padding:0 .5rem}
  .wkt-hdr form{flex:1 1 0}
  .wkt-brand{display:none}
}
@media (min-width:1024px){
  html.wkt-pin body{padding-left:15rem;transition:padding-left var(--wkt-t)}
  html.wkt-pin.wkt-mini body{padding-left:4.5rem}
  html.wkt-pin #wktNav{transform:none;top:3.5rem;width:15rem;z-index:20}
  html.wkt-pin.wkt-mini #wktNav{width:4.5rem}
  html.wkt-pin .wkt-nav-head{display:none}
  html.wkt-pin .wkt-nav-link span{max-width:11rem}
  html.wkt-pin.wkt-mini .wkt-nav-link{height:4rem;font-size:.625rem}
  /* 4.5rem の帯の中央: (4.5 - 1.5) / 2 = 1.5rem。幅に依存しない固定値 */
  html.wkt-pin.wkt-mini .wkt-nav-link svg{left:1.5rem;top:.625rem;width:1.5rem;height:1.5rem;transform:none}
  html.wkt-pin.wkt-mini .wkt-nav-link span{left:0;top:2.5rem;width:4.5rem;max-width:4.5rem;padding:0 .125rem;box-sizing:border-box;text-align:center;transform:none}
  html.wkt-pin.wkt-mini .wkt-nav-sep{margin:.5rem .75rem}
}
@media (prefers-reduced-motion:reduce){#wktNav,#wktScrim,html.wkt-pin body,.wkt-hdr .wkt-tool-btn{transition:none}}`;
    document.head.appendChild(style);

    const ICON = {
        menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
        x: '<path d="M18 6 6 18M6 6l12 12"/>',
        home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
        trend: '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
        star: '<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/>',
        clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
        search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
        help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
        pulse: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
        short: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="m10 9 5 3-5 3z"/>',
        mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    };
    const svg = (p, n = 20) => `<svg viewBox="0 0 24 24" width="${n}" height="${n}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
    // null は区切り線
    const ITEMS = [
        ["/wkt", "ホーム", "home"], ["/wkt/shorts", "ショート", "short"], ["/wkt/trend", "トレンド", "trend"], ["/wkt/cl/fav", "お気に入り", "star"],
        ["/wkt/cl/history", "閲覧履歴", "clock"], ["/wkt/cl/shistory", "検索履歴", "search"],
        null,
        ["/blog/b/wkthelp", "ヘルプ", "help"], ["/blog/b/stats", "稼働状況", "pulse"], ["/blog/b/form", "お問い合わせ", "mail"],
    ];

    document.addEventListener("DOMContentLoaded", () => {
        const h = document.querySelector("header.wkt-hdr") || document.querySelector("header");
        if (!h) { root.classList.remove("wkt-pin"); return; }

        const nav = document.createElement("nav");
        nav.id = "wktNav";
        nav.setAttribute("aria-label", "メインメニュー");
        nav.tabIndex = -1;
        nav.innerHTML = `<div class="wkt-nav-head"><span>わかめtube Pro</span><button type="button" class="wkt-nav-x" aria-label="メニューを閉じる">${svg(ICON.x)}</button></div>`
            + ITEMS.map(i => i
                ? `<a class="wkt-nav-link" href="${i[0]}" title="${i[1]}"${i[0] === path ? ' aria-current="page"' : ""}>${svg(ICON[i[2]])}<span>${i[1]}</span></a>`
                : '<div class="wkt-nav-sep"></div>').join("");
        const scrim = document.createElement("div");
        scrim.id = "wktScrim";
        document.body.append(scrim, nav);

        // ヘッダーの左の枠に、☰ とサイト名を足す(枠が無いヘッダーなら、作る)
        const btn = document.createElement("button");
        btn.id = "wktMenuBtn";
        btn.type = "button";
        btn.setAttribute("aria-label", "メニュー");
        btn.setAttribute("aria-controls", "wktNav");
        btn.innerHTML = svg(ICON.menu, 24);
        const brand = document.createElement("a");
        brand.className = "wkt-brand";
        brand.href = "/wkt";
        brand.textContent = "わかめtube Pro";
        let slot = h.querySelector(".wkt-hdr-left");
        if (!slot) { slot = document.createElement("div"); slot.className = "wkt-hdr-left"; h.prepend(slot); }
        slot.prepend(btn, brand);

        // 見えていない間は、Tab キーで中に入れないようにする
        const sync = () => {
            const open = root.classList.contains("wkt-open");
            nav.inert = !(open || wide.matches);
            btn.setAttribute("aria-expanded", String(wide.matches ? !root.classList.contains("wkt-mini") : open));
        };

        const close = () => { root.classList.remove("wkt-open"); sync(); btn.focus({ preventScroll: true }); };
        btn.addEventListener("click", () => {
            if (wide.matches) { // 広い画面: 「広い」と「細い帯」の切り替え(覚えておく)
                save(root.classList.toggle("wkt-mini") ? "1" : "0");
                sync();
            } else { // 狭い画面: 上に重ねて出す
                root.classList.toggle("wkt-open");
                sync();
                if (root.classList.contains("wkt-open")) nav.focus({ preventScroll: true }); // 先頭のリンクではなく、メニュー全体にフォーカス(青い枠が出ない)
            }
        });
        scrim.addEventListener("click", close);
        nav.querySelector(".wkt-nav-x").addEventListener("click", close);
        document.addEventListener("keydown", e => { if (e.key === "Escape" && root.classList.contains("wkt-open")) close(); });
        wide.addEventListener("change", () => { root.classList.remove("wkt-open"); sync(); });
        sync();
    });
})();

// 「/」キーで検索欄へ (文字を入力している最中は、そのまま「/」が入る)
document.addEventListener("keydown", e => {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = document.activeElement;
    if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
    const box = document.getElementById("searchbox");
    if (!box) return;
    e.preventDefault();
    box.focus();
});

$(function () {
    function getSearchHistory() {
        let history = JSON.parse(localStorage.getItem('searchHistory')) || [];
        return history;
    }
    // ヘッダーの検索欄(#searchbox)と、動画ページのサイドバーの検索欄(属性 data-wkt-suggest)で、同じサジェストを出す
    $('#searchbox, [data-wkt-suggest]').each(function () {
        const box = $(this);
        const form = this.form;
        box.autocomplete({
            source: function (request, response) {
                let searchTerm = request.term.trim();
                if (searchTerm.length > 0) {
                    $.ajax({
                        url: '/wkt/back/suggest',
                        data: { keyword: searchTerm },
                        success: function (data) {
                            response(data.length > 0 ? data : getSearchHistory());
                        }
                    });
                } else {
                    response(getSearchHistory());
                }
            },
            delay: 1,
            minLength: 0,
            select: function (event, ui) {
                box.val(ui.item.value);
                form.requestSubmit();
            }
        });
        box.on('focus', function () {
            box.autocomplete('search', box.val());
        });
    });
});

// ===== 動画・チャンネル・再生リストの履歴/お気に入り(動画ページ・チャンネルページ・再生リストページ共通) =====
// localStorage の wakametubehistory / wakametubefavorites に入れる。動画は type なし、チャンネルは "channel"、再生リストは "playlist"。
// 文字はエスケープ済みで保存する(表示側は innerHTML にそのまま入れる)
const WKT_STAR_ON = "https://wsrv.nl/?url=https://kotonohaworks.com/free-icons/wp-content/uploads/kkrn_icon_hoshi_1.png";
const WKT_STAR_OFF = "https://wsrv.nl/?url=https://kotonohaworks.com/free-icons/wp-content/uploads/kkrn_icon_hoshi_4.png";

function wktEsc(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function wktList(key) {
    try { return JSON.parse(localStorage.getItem(key) || "[]"); } catch (e) { return []; }
}
function wktSame(a, b) {
    const id = e => e.type === "channel" ? e.channelId : e.type === "playlist" ? e.playlistId : e.videoId;
    return a.type === b.type && id(a) === id(b);
}
function wktHas(key, entry) {
    return wktList(key).some(e => wktSame(e, entry));
}
function wktSaveHistory(entry) {
    const list = wktList("wakametubehistory").filter(e => !wktSame(e, entry));
    if (list.length >= 100) list.shift();
    list.push(entry);
    localStorage.setItem("wakametubehistory", JSON.stringify(list));
}
// お気に入りを切り替えて、切り替え後にお気に入りかどうかを返す
function wktToggleFav(entry) {
    const was = wktHas("wakametubefavorites", entry);
    const list = wktList("wakametubefavorites").filter(e => !wktSame(e, entry));
    localStorage.setItem("wakametubefavorites", JSON.stringify(was ? list : [...list, entry]));
    return !was;
}

// お気に入りボタン(data-entry に保存する内容を JSON で持つ)。星でお気に入りを切り替える。
// saveHist が true のボタンだけ、開いたときに履歴へ保存する。
// そのページに showMessage があれば(動画ページ)、切り替えたときに知らせる
function wktBindFav(btn, saveHist) {
    try {
        const entry = JSON.parse(btn.dataset.entry);
        for (const k in entry) entry[k] = k === "type" ? entry[k] : wktEsc(entry[k]);
        const icon = btn.querySelector("img");
        const show = () => { icon.src = wktHas("wakametubefavorites", entry) ? WKT_STAR_ON : WKT_STAR_OFF; };
        if (saveHist) wktSaveHistory(entry);
        show();
        btn.addEventListener("click", () => {
            const now = wktToggleFav(entry);
            show();
            if (typeof showMessage === "function") {
                const name = entry.videoTitle || entry.channelName || entry.title;
                showMessage(`${name}${now ? "を" : "の"}<a href="/wkt/cl/fav" style='color: #60a5fa;'>お気に入り</a>${now ? "に追加" : "を解除"}しました☑️`);
            }
        });
    } catch (e) { console.error(e); }
}

// #wktFavBtn(動画・チャンネル・再生リスト本体のお気に入り。履歴にも保存する)と、
// .wkt-ch-fav(動画ページにあるチャンネルのお気に入り。履歴には保存しない)
$(function () {
    const main = document.getElementById("wktFavBtn");
    if (main) wktBindFav(main, true);
    document.querySelectorAll(".wkt-ch-fav").forEach(b => wktBindFav(b, false));
});

// ===== 再生の続き(wkt-player.js が保存) / 絞り込み / バックアップ =====
// 履歴・お気に入りのページから使う共通の関数。保存済みの文字はエスケープ済みなので、表示側は innerHTML にそのまま入れられる
function wktProgressMap() {
    try {
        const o = JSON.parse(localStorage.getItem("wktProgress") || "{}");
        return o && typeof o === "object" && !Array.isArray(o) ? o : {};
    } catch (e) { return {}; }
}
// 動画ごとの「どこまで見たか」を 1〜99 の整数(%)で返す。記録が無いときは null
function wktProgressPct(id) {
    const p = wktProgressMap()[id];
    if (!p || !(p.d > 0) || !(p.t >= 0)) return null;
    return Math.max(1, Math.min(99, Math.round(p.t / p.d * 100)));
}
// 検索結果・関連動画・チャンネルなど、動画へのリンクにあるサムネイルにも、見た分を赤い線で出す。
// 画像の下の枠線で描くので、各ページの作りは変えない(履歴・お気に入り・「続きから見る」は自分の線があるので除く)
(function () {
    if (typeof document === "undefined") return;
    let queued = false;
    function mark() {
        queued = false;
        const all = wktProgressMap();
        document.querySelectorAll('a[href^="/wkt/watch/"]:not(.resume-card)').forEach(a => {
            const m = /^\/wkt\/watch\/([A-Za-z0-9_-]{11})/.exec(a.getAttribute("href"));
            const img = m && !a.querySelector('[title$="視聴済み"]') && Array.from(a.querySelectorAll("img")).find(i => (i.getAttribute("src") || "").includes(m[1]));
            if (!img) return;
            const p = all[m[1]], pct = p && p.d > 0 ? Math.max(1, Math.min(99, Math.round(p.t / p.d * 100))) : 0;
            if (String(pct) === (img.dataset.wktPct || "0")) return;
            img.dataset.wktPct = pct;
            img.style.borderBottom = pct ? "4px solid" : "";
            img.style.borderImage = pct ? `linear-gradient(to right, #dc2626 ${pct}%, rgba(0,0,0,.6) ${pct}%) 1` : "";
            if (pct) img.title = pct + "% 視聴済み";
        });
    }
    const later = () => { if (!queued) { queued = true; setTimeout(mark, 100); } };
    const start = () => { mark(); new MutationObserver(later).observe(document.body, { childList: true, subtree: true }); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
    window.addEventListener("pageshow", later); // 戻るボタンで戻ったときも最新にする
})();

// 絞り込み: 保存されている文字はエスケープ済みなので、探す文字も同じ形にしてから、大文字小文字を無視して比べる
function wktMatches(entry, query) {
    const q = wktEsc(String(query || "").trim()).toLowerCase();
    if (!q) return true;
    const hay = [entry.videoTitle, entry.title, entry.channelName, entry.folder].filter(Boolean).join("\n").toLowerCase();
    return q.split(/\s+/).every(word => hay.includes(word));
}

const WKT_BACKUP_KEYS = { history: "wakametubehistory", favorites: "wakametubefavorites", searchHistory: "searchHistory", progress: "wktProgress" };
const WKT_ENTRY_FIELDS = ["videoId", "videoTitle", "channelId", "channelName", "channelIcon", "viewCount", "published", "subsc", "videos", "playlistId", "title", "thumbId", "total", "folder"];
const WKT_ID_RE = /^(?:[A-Za-z0-9_-]{1,64}|N\/A)$/;

// 読み込むファイルは信用しない。使う項目だけ取り出し、HTMLに使われる文字(< > " ')は実体参照に置き換え、IDとアイコンのURLは形を確かめる。
// 形が合わなければ null (その1件は読み込まない)
function wktCleanEntry(e) {
    if (!e || typeof e !== "object") return null;
    const type = e.type == null || e.type === "" ? undefined : e.type;
    if (type !== undefined && type !== "channel" && type !== "playlist") return null;
    const out = {};
    if (type) out.type = type;
    for (const k of WKT_ENTRY_FIELDS) {
        const v = e[k];
        if (typeof v !== "string" && typeof v !== "number") continue;
        out[k] = String(v).slice(0, 300).replace(/[<>"']/g, c => ({ "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }
    for (const k of ["videoId", "channelId", "playlistId", "thumbId"]) {
        if (k in out && !WKT_ID_RE.test(out[k])) delete out[k];
    }
    if ("channelIcon" in out && !/^https?:\/\//.test(out.channelIcon)) delete out.channelIcon;
    const need = type === "channel" ? "channelId" : type === "playlist" ? "playlistId" : "videoId";
    return out[need] ? out : null;
}

function wktBackupExport() {
    const data = {};
    for (const name in WKT_BACKUP_KEYS) {
        try { data[name] = JSON.parse(localStorage.getItem(WKT_BACKUP_KEYS[name]) || "null"); } catch (e) { data[name] = null; }
    }
    const blob = new Blob([JSON.stringify({ app: "wakametubeplus", version: 1, exportedAt: new Date().toISOString(), data }, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    const d = new Date();
    const p = n => String(n).padStart(2, "0");
    a.href = URL.createObjectURL(blob);
    a.download = `wakametube-backup-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// バックアップを今のデータに足す(消さない)。足した件数を返す。形が違えば例外
function wktBackupImportText(text) {
    if (text.length > 5 * 1024 * 1024) throw new Error("ファイルが大きすぎます");
    const j = JSON.parse(text);
    if (!j || j.app !== "wakametubeplus" || !j.data || typeof j.data !== "object") throw new Error("わかめtube Proのバックアップではありません");
    let added = 0;
    for (const name of ["history", "favorites"]) {
        const src = Array.isArray(j.data[name]) ? j.data[name] : [];
        const key = WKT_BACKUP_KEYS[name];
        const list = wktList(key);
        for (const raw of src.slice(0, 1000)) {
            const e = wktCleanEntry(raw);
            if (!e) continue;
            const at = list.findIndex(x => wktSame(x, e));
            if (at >= 0) { if (e.folder && !list[at].folder) list[at].folder = e.folder; continue; }
            list.unshift(e); // 取り込んだものは古い側に入れる(新しい順は保たれる)
            added++;
        }
        localStorage.setItem(key, JSON.stringify(name === "history" ? list.slice(-100) : list.slice(-1000)));
    }
    const sh = Array.isArray(j.data.searchHistory) ? j.data.searchHistory : [];
    if (sh.length) {
        let cur = [];
        try { cur = JSON.parse(localStorage.getItem("searchHistory")) || []; } catch (e) { cur = []; }
        for (const q of sh.slice(0, 200)) {
            if (typeof q !== "string" || !q.trim() || q.length > 200 || cur.includes(q)) continue;
            cur.push(q);
            added++;
        }
        localStorage.setItem("searchHistory", JSON.stringify(cur.slice(-100)));
    }
    const pg = j.data.progress && typeof j.data.progress === "object" && !Array.isArray(j.data.progress) ? j.data.progress : {};
    const mine = wktProgressMap();
    for (const id of Object.keys(pg).slice(0, 500)) {
        const p = pg[id];
        if (!/^[A-Za-z0-9_-]{11}$/.test(id) || !p || !(p.t >= 0) || !(p.d > 0) || p.t > p.d) continue;
        if (!mine[id] || (mine[id].u || 0) < (p.u || 0)) { mine[id] = { t: Math.floor(p.t), d: Math.floor(p.d), u: Number(p.u) || 0 }; added++; }
    }
    const keys = Object.keys(mine);
    if (keys.length > 300) keys.sort((a, b) => (mine[a].u || 0) - (mine[b].u || 0)).slice(0, keys.length - 300).forEach(k => delete mine[k]);
    localStorage.setItem("wktProgress", JSON.stringify(mine));
    return added;
}

// 「バックアップ」「読み込み」ボタンを el の中に作る。読み込みが終わると onDone を呼ぶ(無ければページを再読み込み)
function wktMountBackup(el, onDone) {
    const mk = (label, title) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.title = title;
        b.className = "px-3 py-2 bg-gray-700 text-white text-sm rounded hover:bg-gray-600";
        return b;
    };
    const exp = mk("⬇ バックアップ", "履歴・お気に入り・検索履歴・再生の続きをファイルに保存します");
    const imp = mk("⬆ 読み込み", "バックアップのファイルを、いまのデータに足します（消えません）");
    const file = document.createElement("input");
    file.type = "file";
    file.accept = "application/json,.json";
    file.hidden = true;
    exp.addEventListener("click", wktBackupExport);
    imp.addEventListener("click", () => file.click());
    file.addEventListener("change", async () => {
        const f = file.files && file.files[0];
        file.value = "";
        if (!f) return;
        try {
            const n = wktBackupImportText(await f.text());
            alert(`${n}件を追加しました`);
            if (onDone) onDone(); else location.reload();
        } catch (e) { alert("読み込めませんでした: " + (e && e.message ? e.message : e)); }
    });
    el.append(exp, imp, file);
}
