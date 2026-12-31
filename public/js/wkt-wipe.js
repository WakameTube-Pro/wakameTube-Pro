// ===== このブラウザの保存データを全部消してログアウトする ([data-wipe] のボタン) =====
(function () {
    "use strict";
    const CHAT_TOKEN = "wktChat.token";
    // お休み中の端末は、チャットの目印だけ残す (このボタンで、お休みを外せないように)
    async function keepIfBanned() {
        try {
            const token = localStorage.getItem(CHAT_TOKEN);
            if (!token) return null;
            const d = await (await fetch("/chat/api/poll?room=main", { headers: { Authorization: "Bearer " + token } })).json();
            return d && d.ban ? token : null;
        } catch (e) { return null; }
    }
    const quietly = async (fn) => { try { await fn(); } catch (e) { /* 消せるものは消す */ } };
    async function wipe(button) {
        if (!window.confirm("このブラウザに保存されている、履歴・お気に入り・再生位置・設定・チャットの名前・ゲームのデータを全部消して、ログアウトします。元に戻せません。よろしいですか？")) return;
        button.disabled = true;
        const keep = await keepIfBanned();
        try {
            const res = await fetch("/logout", { method: "POST", credentials: "same-origin" });
            if (!res.ok) throw new Error("HTTP " + res.status);
        } catch (e) {
            button.disabled = false;
            window.alert("ログアウトできなかったので、何も消していません。通信を確認して、もう一度押してください。");
            return;
        }
        await quietly(() => { localStorage.clear(); if (keep) localStorage.setItem(CHAT_TOKEN, keep); });
        await quietly(() => sessionStorage.clear());
        await quietly(() => document.cookie.split(";").forEach((c) => { document.cookie = c.split("=")[0].trim() + "=; path=/; max-age=0"; }));
        await quietly(async () => (await indexedDB.databases()).forEach((db) => indexedDB.deleteDatabase(db.name)));
        await quietly(async () => Promise.all((await caches.keys()).map((k) => caches.delete(k))));
        await quietly(async () => Promise.all((await navigator.serviceWorker.getRegistrations()).map((r) => r.unregister())));
        location.replace("/login");
    }
    document.querySelectorAll("[data-wipe]").forEach((b) => b.addEventListener("click", () => wipe(b)));
})();
