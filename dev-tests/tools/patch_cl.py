import sys
def patch(path, fav):
    s=open(path,encoding='utf-8').read()
    def rep(old,new,cnt=1):
        nonlocal s
        assert s.count(old)==cnt,(path,old[:50],s.count(old))
        s=s.replace(old,new)

    folder_html = '''
            <select id="wkt-folder" aria-label="フォルダ" class="bg-gray-800 text-white p-2 rounded border border-gray-700"></select>
            <select id="wkt-sort" aria-label="並び順" class="bg-gray-800 text-white p-2 rounded border border-gray-700">
                <option value="new">追加が新しい順</option>
                <option value="old">追加が古い順</option>
                <option value="title">タイトル順</option>
            </select>''' if fav else ''
    rep('''        <p id="no-history" class="hidden">''','''        <div class="flex flex-wrap items-center gap-2 mb-4" id="wkt-tools">
            <input id="wkt-filter" type="search" autocomplete="off" placeholder="タイトル・チャンネル名で絞り込み" aria-label="絞り込み" class="flex-1 min-w-[12rem] bg-gray-800 text-white p-2 rounded border border-gray-700">'''+folder_html+'''
            <span id="wkt-backup" class="flex gap-2"></span>
        </div>
        <p id="no-match" class="hidden text-gray-400">条件に合うものはありません(´・ω・｀)</p>
        <p id="no-history" class="hidden">''')

    if fav:
        rep('let currentFilter = "all";','''let currentFilter = "all";
let filterText = "";
let folderFilter = "";   // "" = すべて / NONE_FOLDER = 未分類 / それ以外 = そのフォルダ名(保存時にエスケープ済み)
const NONE_FOLDER = "\\u0000none";
const MAX_FOLDER_LEN = 30;''')
        order='''function orderItems(list) {
    const mode = document.getElementById("wkt-sort").value;
    const copy = list.slice();
    if (mode === "old") return copy;
    if (mode === "title") {
        const name = v => String(v.videoTitle || v.title || v.channelName || "");
        return copy.sort((a, b) => name(a).localeCompare(name(b), "ja"));
    }
    return copy.reverse();
}
function folderOk(v) {
    if (!folderFilter) return true;
    return folderFilter === NONE_FOLDER ? !v.folder : v.folder === folderFilter;
}
'''
        filt='v && (currentFilter === "all" || (v.type || "video") === currentFilter) && wktMatches(v, filterText) && folderOk(v)'
        searching='!!(filterText.trim() || folderFilter)'
    else:
        rep('let currentFilter = "all";','let currentFilter = "all";\nlet filterText = "";')
        order='''function orderItems(list) {
    return list.slice().reverse();
}
'''
        filt='v && (currentFilter === "all" || (v.type || "video") === currentFilter) && wktMatches(v, filterText)'
        searching='!!filterText.trim()'

    rep('function displayHistory() {\n    const history = getHistoryFromLocalStorage().reverse().filter(v => currentFilter === "all" || (v.type || "video") === currentFilter);',
        order+'\nfunction displayHistory() {\n    const history = orderItems(getHistoryFromLocalStorage()).filter(v => '+filt+');')

    rep('''    if (!history || history.length === 0) {
        noHistoryMsg.classList.remove("hidden");
        loadMoreButton.classList.add("hidden");
        return;
    } else {
        noHistoryMsg.classList.add("hidden");
    }''','''    const noMatchMsg = document.getElementById("no-match");
    noMatchMsg.classList.add("hidden");
    if (!history || history.length === 0) {
        const searching = @SEARCHING@;
        (searching ? noMatchMsg : noHistoryMsg).classList.remove("hidden");
        if (searching) noHistoryMsg.classList.add("hidden");
        loadMoreButton.classList.add("hidden");
        return;
    } else {
        noHistoryMsg.classList.add("hidden");
    }'''.replace('@SEARCHING@',searching))

    extra='''            item.innerHTML = card(video) + REMOVE_BTN@MOVE@;
            item.querySelector("[data-remove]").addEventListener("click", () => removeItem(video, item));
            // どこまで見たか(動画のみ)。数値だけを使って幅を決める
            const pct = video.type ? null : wktProgressPct(video.videoId);
            const thumb = item.querySelector("a.relative");
            if (pct && thumb) thumb.insertAdjacentHTML("beforeend", `<div class="absolute bottom-0 left-0 right-0 h-1 bg-black bg-opacity-60" title="${pct}% 視聴済み"><div class="h-full bg-red-600" style="width:${pct}%"></div></div>`);
'''.replace('@MOVE@',' + MOVE_BTN' if fav else '')
    if fav:
        extra+='''            if (video.folder) item.insertAdjacentHTML("beforeend", `<span class="absolute top-5 left-5 z-10 max-w-[60%] truncate rounded bg-black bg-opacity-70 px-2 py-0.5 text-xs text-gray-200">📁 ${video.folder}</span>`);
            item.querySelector("[data-move]").addEventListener("click", () => moveToFolder(video));
'''
    rep('''            item.innerHTML = card(video) + REMOVE_BTN;
            item.querySelector("[data-remove]").addEventListener("click", () => removeItem(video, item));
''', extra)

    if fav:
        rep('// 保存分と画面のカードから1件だけ消す', r'''// フォルダに入れるボタン(「解除」ボタンの左隣)
const MOVE_BTN = `<button type="button" data-move title="フォルダに入れる" aria-label="フォルダに入れる" class="absolute top-5 right-16 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-black bg-opacity-70 text-white hover:bg-blue-600 transition">📁</button>`;

// 保存されているフォルダ名はエスケープ済み。prompt に出すときだけ元の文字に戻す
function unesc(s) {
    return String(s).replace(/&amp;|&lt;|&gt;|&quot;|&#39;/g, m => ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" }[m]));
}

function folderNames() {
    const set = new Set();
    getHistoryFromLocalStorage().forEach(e => { if (e && e.folder) set.add(e.folder); });
    return Array.from(set).sort((a, b) => a.localeCompare(b, "ja"));
}

// 選択肢の value は、エスケープ済みのフォルダ名をそのまま使う(比較も同じ形どうし)
function renderFolderSelect() {
    const sel = document.getElementById("wkt-folder");
    const names = folderNames();
    if (folderFilter && folderFilter !== NONE_FOLDER && !names.includes(folderFilter)) folderFilter = "";
    sel.replaceChildren();
    const add = (value, html) => { const o = document.createElement("option"); o.value = value; o.innerHTML = html; sel.append(o); };
    add("", "すべてのフォルダ");
    add(NONE_FOLDER, "未分類");
    names.forEach(n => add(n, "📁 " + n));
    sel.value = folderFilter;
}

function moveToFolder(video) {
    const names = folderNames();
    const hint = names.length ? "\n既存のフォルダ: " + names.map(unesc).join(" / ") : "";
    const input = prompt("入れるフォルダの名前を入力してください（空にするとフォルダから出します）" + hint, video.folder ? unesc(video.folder) : "");
    if (input === null) return;
    const name = input.replace(/[\u0000-\u001f]/g, "").trim().slice(0, MAX_FOLDER_LEN);
    const list = getHistoryFromLocalStorage();
    const target = list.find(e => wktSame(e, video));
    if (!target) return;
    if (name) target.folder = wktEsc(name); else delete target.folder;
    localStorage.setItem(STORE_KEY, JSON.stringify(list));
    showMessage(name ? "フォルダに入れました" : "フォルダから出しました");
    renderFolderSelect();
    displayHistory();
}

// 保存分と画面のカードから1件だけ消す''')

    wiring='''    const filterInput = document.getElementById("wkt-filter");
    let filterTimer = null;
    filterInput.addEventListener("input", () => {
        clearTimeout(filterTimer);
        filterTimer = setTimeout(() => { filterText = filterInput.value; displayHistory(); }, 150);
    });
    wktMountBackup(document.getElementById("wkt-backup"));
'''
    if fav:
        wiring+='''    document.getElementById("wkt-folder").addEventListener("change", e => { folderFilter = e.target.value; displayHistory(); });
    document.getElementById("wkt-sort").addEventListener("change", displayHistory);
    renderFolderSelect();
'''
    rep('''document.addEventListener("DOMContentLoaded", () => {
    displayHistory();''','''document.addEventListener("DOMContentLoaded", () => {
'''+wiring+'''    displayHistory();''')
    open(path,'w',encoding='utf-8').write(s)
base=sys.argv[1]
patch(base+'/views/tube/cl/history.ejs',False)
patch(base+'/views/tube/cl/fav.ejs',True)
print("patched")
