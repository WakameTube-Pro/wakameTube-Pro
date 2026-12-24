// 多言語の音声を、言語ごとに分ける。
// 言語と種類は、googlevideo の音声URLの xtags に入っている (例: xtags=acont=dubbed-auto:lang=en-US)。どのサーバーから取っても使える。
const KINDS = { original: "オリジナル", dubbed: "吹き替え", "dubbed-auto": "自動吹き替え", descriptive: "解説音声", secondary: "副音声" };
const names = new Intl.DisplayNames(["ja"], { type: "language" });

// { group: 表示名, rank: 並び順 } / 言語が分からなければ null
function trackOf(audio) {
    let xtags = "";
    try { xtags = new URL(audio.url).searchParams.get("xtags") || ""; } catch { /* URL でなければ、言語は分からない */ }
    const tags = Object.fromEntries(xtags.split(":").map((p) => p.split("=")));
    let group = "", rank = 3;
    if (tags.lang && tags.lang !== "und") {
        let lang = tags.lang;
        try { lang = names.of(tags.lang); } catch { /* 知らない形のコードは、そのまま出す */ }
        group = KINDS[tags.acont] ? `${lang}（${KINDS[tags.acont]}）` : lang;
        if (/^ja\b/.test(tags.lang)) rank = 2;
    } else if (audio.track) {
        group = String(audio.track); // RapidAPI が返す言語名
    } else {
        return null;
    }
    if (tags.acont === "original") rank = 1;
    if (audio.isDefault) rank = 0;
    return { group, rank };
}

// 言語が2つ以上あるときだけ、言語ごとに並べ替えて group を付ける。それ以外は何も変えない。
// 並び: 取得元の既定 → オリジナル → 日本語 → その他 → 言語不明。先頭が、最初に選ばれる音声になる
function groupAudio(list) {
    const tracks = list.map(trackOf);
    if (new Set(tracks.filter(Boolean).map((t) => t.group)).size < 2) return list;
    const groups = new Map();
    list.forEach((audio, i) => {
        const { group, rank } = tracks[i] || { group: "言語不明", rank: 4 };
        if (!groups.has(group)) groups.set(group, { rank, items: [] });
        const g = groups.get(group);
        g.rank = Math.min(g.rank, rank);
        // 閉じた選択欄でも言語が分かるように、名前の先頭に付ける
        g.items.push({ ...audio, group, name: `${group} ${String(audio.name).replace(/^.* - /, "")}` });
    });
    return [...groups.values()].sort((a, b) => a.rank - b.rank).flatMap((g) => g.items);
}

module.exports = { groupAudio };
