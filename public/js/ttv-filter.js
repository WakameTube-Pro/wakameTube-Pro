// ============================================================
// Twitch の一覧ページ用: 表示中のカードをその場で絞り込む (クライアント側だけ)
// ------------------------------------------------------------
// 使い方:
//   <input type="search" data-ttv-filter="#listId" data-ttv-count="#countId" data-ttv-empty="#emptyId">
//   <div id="listId" data-ttv-filter-list> … <article class="result-item"> … </div>
// 入力した語(スペース区切りでAND)を、カードの文字(タイトル・チャンネル名など)に
// すべて含むカードだけを表示する。サーバーには何も送らない。
// ============================================================
(function () {
    "use strict";

    function init() {
        var inputs = document.querySelectorAll("[data-ttv-filter]");
        Array.prototype.forEach.call(inputs, function (input) {
            var list = document.querySelector(input.getAttribute("data-ttv-filter"));
            if (!list) return;
            var items = Array.prototype.slice.call(list.querySelectorAll(".result-item"));
            var countEl = document.querySelector(input.getAttribute("data-ttv-count") || "");
            var emptyEl = document.querySelector(input.getAttribute("data-ttv-empty") || "");

            function apply() {
                var words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
                var shown = 0;
                items.forEach(function (it) {
                    var text = (it.textContent || "").toLowerCase();
                    var ok = words.every(function (w) { return text.indexOf(w) !== -1; });
                    it.hidden = !ok;
                    if (ok) shown++;
                });
                // 見出し(棚)の中のカードが全部隠れたら、その棚ごと隠す
                var sections = list.querySelectorAll("section");
                Array.prototype.forEach.call(sections, function (sec) {
                    var its = sec.querySelectorAll(".result-item");
                    if (!its.length) return;
                    var any = Array.prototype.some.call(its, function (it) { return !it.hidden; });
                    sec.hidden = !any;
                });
                if (countEl) {
                    countEl.textContent = words.length
                        ? shown + " / " + items.length + "件を表示"
                        : "";
                }
                if (emptyEl) emptyEl.hidden = !(words.length && shown === 0 && items.length > 0);
            }

            input.addEventListener("input", apply);
            // IME 変換中の Enter でフォームが送信されないように
            input.addEventListener("keydown", function (e) {
                if (e.key === "Enter") e.preventDefault();
            });
            // ブラウザの戻る等で値が戻ったとき
            input.addEventListener("search", apply);
            apply();
        });
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
})();
