// ===== 画面いっぱい表示: 全画面(OSのフルスクリーン)にせず、ブラウザのタブの中いっぱいに動画を広げる =====
// 通常の再生ページと Edu / nocookie の再生ページで共通。切り替え: ボタン / t キー / Esc(戻る)
(function () {
    "use strict";
    const frame = document.querySelector(".video-frame, .iframe-container");
    if (!frame) return;
    const KEY = "wktWide";
    const style = document.createElement("style");
    style.textContent = `
.wkt-wide-open{display:block;margin:.5rem 0 0 auto;background:#374151;color:#fff;border:0;border-radius:.375rem;padding:.4rem .8rem;min-height:36px;cursor:pointer;font-size:.85rem}
.wkt-wide-close{display:none}
body.wkt-wide-on{overflow:hidden}
body.wkt-wide-on .wkt-wide-target{position:fixed!important;top:0!important;left:0!important;width:100vw!important;height:100vh!important;height:100dvh!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;aspect-ratio:auto!important;border-radius:0!important;background:#000;z-index:2147483000}
body.wkt-wide-on .wkt-wide-target>video,body.wkt-wide-on .wkt-wide-target>iframe{width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;object-fit:contain;border-radius:0!important}
body.wkt-wide-on .wkt-wide-close{display:block;position:fixed;top:calc(8px + env(safe-area-inset-top,0px));right:8px;z-index:2147483001;width:44px;height:44px;border:0;border-radius:9999px;background:rgba(0,0,0,.6);color:#fff;cursor:pointer;font-size:1.1rem;opacity:.7}
body.wkt-wide-on .wkt-px-banner:not([hidden]){position:fixed;left:8px;right:8px;bottom:64px;z-index:2147483001}`;
    document.head.appendChild(style);
    frame.classList.add("wkt-wide-target");

    const button = (cls, text, label) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = cls; b.textContent = text; b.title = label; b.setAttribute("aria-label", label);
        return b;
    };
    const open = button("wkt-wide-open", "⛶ 画面いっぱい", "タブいっぱいに表示 (t)");
    const close = button("wkt-wide-close", "✕", "元の大きさに戻す (Esc)");
    frame.insertAdjacentElement("afterend", open);
    document.body.appendChild(close);

    // 連続再生で次の動画へ移っても、広げたままにする(このタブの中だけ覚える)
    function set(on) {
        document.body.classList.toggle("wkt-wide-on", on);
        try { if (on) sessionStorage.setItem(KEY, "1"); else sessionStorage.removeItem(KEY); } catch (e) { /* 覚えられなくても動く */ }
    }
    const isOn = () => document.body.classList.contains("wkt-wide-on");
    open.addEventListener("click", () => set(true));
    close.addEventListener("click", () => set(false));
    document.addEventListener("keydown", (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
        const t = e.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
        if (e.key === "Escape" && isOn()) set(false);
        else if ((e.key === "t" || e.key === "T") && !e.shiftKey) set(!isOn());
    });
    try { if (sessionStorage.getItem(KEY) === "1") set(true); } catch (e) { /* 同上 */ }
})();
