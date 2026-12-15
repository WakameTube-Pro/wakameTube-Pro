// 動画の概要欄を「リンクが途中で切れていない」文字列と HTML にする。
//
// YouTube の概要欄は、長い URL の表示テキストを「https://example.com/abc…」のように省略して返してくる
// (本当の宛先は、そのテキストに付いているリンク情報のほうにある)。
// そのまま使うと、リンクが途中で切れて開けない。ここで本当の URL に戻す。

// youtube.com/redirect?q=<本当のURL> の形なら、q の中身を取り出す
function unwrapRedirect(url) {
  try {
    const u = new URL(url);
    if (/(^|\.)youtube\.com$/.test(u.hostname) && u.pathname === '/redirect') {
      const q = u.searchParams.get('q');
      if (q && /^https?:\/\//i.test(q)) return q;
    }
  } catch (e) { /* URL として読めなければ、そのまま */ }
  return url;
}

// 概要欄の1かたまり(run)の文字。URL のように見える省略テキストは、リンク先の URL に置き換える
function runText(run) {
  const text = String(run?.text ?? '');
  const raw = run?.endpoint?.payload?.url || run?.endpoint?.metadata?.url || run?.endpoint?.url || '';
  if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw)) return text;
  if (!/^https?:\/\//i.test(text.trim())) return text; // 「公式サイト」のような別の表示名は、そのまま
  return unwrapRedirect(raw);
}

// info: youtubei.js の getInfo の結果
function fullDescription(info) {
  const desc = info?.secondary_info?.description;
  let rebuilt = '';
  if (Array.isArray(desc?.runs) && desc.runs.length) rebuilt = desc.runs.map(runText).join('');
  if (!rebuilt) rebuilt = String(desc?.text ?? '');

  // 動画の基本情報の説明文は、URL を省略せずに持っている。作り直した文に省略記号(…)が残るとき・短いときは、こちらを使う
  const basic = info?.basic_info?.short_description;
  if (typeof basic === 'string' && basic.trim()) {
    const stillCut = /https?:\/\/[^\s…]*…/.test(rebuilt);
    if (!rebuilt.trim() || stillCut || basic.length > rebuilt.length) return basic;
  }
  return rebuilt;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// URL に使える文字: 英数字と記号、パーセントエンコード、HTMLエスケープ済みの &amp;、かな・漢字
// (空白、日本語の句読点・かっこ、<>"' は含めない)
const URL_RE = /https?:\/\/(?:[A-Za-z0-9\-._~:\/?#\[\]@!$*+,;=%()]|&amp;|[ぁ-ゖァ-ヺー一-鿿])+/g;

// テキスト → HTML。まずエスケープしてから、URL と改行だけをタグにする (概要欄の文字が HTML として解釈されることはない)
function descriptionToHtml(text) {
  return esc(text)
    .replace(URL_RE, (u) => {
      // 文末の句読点や閉じかっこは、リンクに含めない (かっこは、URLの中で対になっているときだけ残す)
      let url = u;
      let tail = '';
      for (;;) {
        const last = url.slice(-1);
        const unpaired = last === ')' && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length;
        if (/[.,;:!?\]*]/.test(last) || unpaired) { tail = last + tail; url = url.slice(0, -1); } else break;
      }
      if (!/^https?:\/\/.+/.test(url)) return u;
      return '<a href="' + url + '" target="_blank" rel="noopener noreferrer" class="!text-blue-400 hover:!text-blue-300 underline underline-offset-2 break-all">' + url + '</a>' + tail;
    })
    .replace(/\n/g, '<br>');
}

module.exports = { fullDescription, descriptionToHtml, unwrapRedirect };
