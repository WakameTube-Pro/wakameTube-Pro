"use strict";
// ツール「SolidCraft」(パラメトリック3D CAD)の表示元。
//
// SolidCraft(https://github.com/tangency-labs/solidcraft)は Rust 製で、Web 版は WebAssembly。
// 展開すると約270MB(WASM だけで約250MB)あるので、このサイトには同梱しない。
// 代わりに、GitHub Actions が GitHub Pages に公開している公式の Web 版を、開くたびにそのまま
// iframe で読み込む。サイト側にはファイルも保存処理も無く、公式が更新されれば自動で新しくなる。
//
// 公開先が変わったときは BASE だけ直せばよい。

const BASE = "https://docs.solidcraft.io";

// 公式が並べている 3 つの Web 版(packaging/web-channels.sh)。
// どれも設計の保存場所はアプリ側で分けられているので、切り替えても設計は混ざらない。
const CHANNELS = [
    { id: "stable", label: "安定版", note: "最新の正式リリース", path: "/app/" },
    { id: "rc", label: "先行版", note: "次のリリース候補(無いときは案内の画面が出ます)", path: "/app-rc/" },
    { id: "edge", label: "開発版", note: "GitHub の main の最新(不安定なことがあります)", path: "/app-edge/" },
].map((c) => Object.freeze({ ...c, url: BASE + c.path }));

// ?ch= の値から表示する版を選ぶ。許可リストにある id だけを通し、それ以外(配列・未知の値・空)は安定版にする。
// iframe の src には、ここで選んだ固定の URL しか入らない(入力された文字列は使わない)。
function pickChannel(id) {
    return CHANNELS.find((c) => c.id === id) || CHANNELS[0];
}

module.exports = { BASE, CHANNELS, pickChannel };
