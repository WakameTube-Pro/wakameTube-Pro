#!/usr/bin/env python3
"""ライトテーマ用の CSS(public/css/wkt-theme.css)を作る。使い方: python3 tools/build_theme_css.py <src ディレクトリ>

画面のほとんどは Tailwind のクラス(bg-gray-800 text-white など、暗い色)で作ってあるので、
「ライト」のときだけ、それらのクラスの色を明るい色に差し替える。ダークのときは何も上書きしない(今までの見た目のまま)。
色を足したいときは、下の表を直して、このスクリプトをもう一度動かす。
"""
import sys, os, re

P = 'html[data-wkt-theme="light"]'

def esc(token):  # クラス名 → CSS のセレクタ用に、: / . をエスケープ
    return re.sub(r'([:/.\[\]%])', r'\\\1', token)

rules = []
def rule(sel, decl): rules.append(f'{sel}{{{decl}}}')

# ---------- 背景 ----------
BG = {
    'bg-gray-900': '#f3f4f6', 'bg-zinc-900': '#f3f4f6',
    'bg-gray-800': '#ffffff',
    'bg-gray-700': '#e5e7eb',
    'bg-gray-600': '#d1d5db',
    'bg-gray-500': '#9ca3af', 'bg-gray-400': '#9ca3af',
    'bg-gray-900/60': 'rgba(229,231,235,.85)', 'bg-gray-900/40': 'rgba(229,231,235,.6)',
    'bg-gray-500/40': 'rgba(156,163,175,.35)',
}
for k, v in BG.items(): rule(f'{P} .{esc(k)}', f'background-color:{v}')
# カード(白)は、ページの背景(薄いグレー)から浮いて見えるように、細い枠を付ける
rule(f'{P} .bg-gray-800', 'box-shadow:0 1px 2px rgba(17,24,39,.06),0 0 0 1px rgba(17,24,39,.06)')
rule(f'{P} .bg-gray-800.shadow-lg, {P} .bg-gray-800.shadow-md, {P} .bg-gray-800.shadow-xl', 'box-shadow:0 4px 12px rgba(17,24,39,.12),0 0 0 1px rgba(17,24,39,.06)')
HOVER_BG = {
    'hover:bg-gray-700': '#d1d5db', 'hover:bg-gray-600': '#cfd4db', 'hover:bg-gray-400': '#cfd4db',
    'hover:bg-white/5': 'rgba(17,24,39,.05)', 'hover:bg-white/10': 'rgba(17,24,39,.08)',
}
for k, v in HOVER_BG.items(): rule(f'{P} .{esc(k)}:hover', f'background-color:{v}')

# ---------- 文字 ----------
TEXT = {
    'text-white': '#111827', 'text-gray-100': '#1f2937', 'text-gray-200': '#1f2937', 'text-gray-300': '#374151',
    'text-gray-400': '#4b5563', 'text-gray-500': '#6b7280',
    'text-blue-300': '#1d4ed8', 'text-blue-400': '#2563eb', 'text-blue-500': '#2563eb',
    'text-green-300': '#15803d', 'text-green-400': '#15803d',
    'text-red-300': '#dc2626', 'text-red-400': '#dc2626', 'text-red-500': '#dc2626',
    'text-yellow-300': '#a16207', 'text-yellow-400': '#a16207',
    'text-amber-200': '#92400e', 'text-amber-400': '#b45309',
    'text-pink-400': '#db2777', 'text-emerald-400': '#047857', 'text-purple-400': '#7e22ce',
    'text-zinc-400': '#52525b', 'text-zinc-500': '#71717a',
}
for k, v in TEXT.items(): rule(f'{P} .{esc(k)}', f'color:{v}')
HOVER_TEXT = {
    'hover:text-white': '#000000', 'hover:text-gray-100': '#000000', 'hover:text-gray-200': '#111827', 'hover:text-gray-300': '#111827',
    'hover:text-blue-300': '#1e40af', 'hover:text-blue-400': '#1d4ed8',
    'hover:text-green-400': '#166534', 'hover:text-yellow-400': '#854d0e',
}
for k, v in HOVER_TEXT.items(): rule(f'{P} .{esc(k)}:hover', f'color:{v}')
rule(f'{P} .group:hover .group-hover\\:text-white', 'color:#000000')
rule(f'{P} .group:hover .group-hover\\:text-blue-400', 'color:#1d4ed8')
rule(f'{P} .fill-yellow-400', 'fill:#ca8a04')
rule(f'{P} .placeholder-gray-400::placeholder', 'color:#6b7280')

# 強制指定(!text-blue-400 など。Tailwind の「!」)も、同じ色に差し替える
for k, v in TEXT.items(): rule(f'{P} .\\!{k}', f'color:{v}!important')
for k, v in HOVER_TEXT.items(): rule(f'{P} .{esc(k.replace(":", ":!", 1))}:hover', f'color:{v}!important')
for k, v in BG.items(): rule(f'{P} .\\!{esc(k)}', f'background-color:{v}!important')
# HTML の style 属性に直接書かれている、暗い画面向けのリンクの青(JS が出すお知らせなどにある)
rule(f'{P} [style*="#60a5fa"]', 'color:#2563eb!important')

# ---------- 枠・リング・グラデーション ----------
for k, v in {'border-gray-700': '#d1d5db', 'border-gray-600': '#d1d5db', 'border-gray-500': '#9ca3af'}.items():
    rule(f'{P} .{k}', f'border-color:{v}')
rule(f'{P} .divide-gray-700>:not([hidden])~:not([hidden])', 'border-color:#d1d5db')
for k, v in {'ring-gray-500': '#d1d5db', 'ring-gray-600': '#d1d5db', 'ring-white/5': 'rgba(17,24,39,.08)',
             'ring-white/10': 'rgba(17,24,39,.12)', 'ring-white/20': 'rgba(17,24,39,.2)'}.items():
    rule(f'{P} .{esc(k)}', f'--tw-ring-color:{v}')
rule(f'{P} .hover\\:ring-white\\/20:hover', '--tw-ring-color:rgba(17,24,39,.2)')
rule(f'{P} .from-gray-800', '--tw-gradient-from:#ffffff var(--tw-gradient-from-position);--tw-gradient-to:rgb(255 255 255 / 0) var(--tw-gradient-to-position);--tw-gradient-stops:var(--tw-gradient-from),var(--tw-gradient-to)')
rule(f'{P} .to-gray-600', '--tw-gradient-to:#e5e7eb var(--tw-gradient-to-position)')

# ---------- 色つき・黒い背景の上の文字は、白(元の色)のままにする ----------
solid = []
for c, shades in {'blue': (500, 600, 700), 'red': (500, 600, 700), 'green': (500, 600, 700), 'indigo': (500, 600, 700),
                  'purple': (500, 600, 700), 'yellow': (500, 600), 'amber': (500, 600), 'orange': (500, 600),
                  'pink': (500, 600), 'teal': (500, 600), 'emerald': (500, 600)}.items():
    solid += [f'bg-{c}-{n}' for n in shades]
solid += ['from-blue-500', 'from-red-600', 'from-indigo-600', 'to-indigo-600', 'to-purple-600', 'to-red-500']
solid += ['bg-black'] + [f'bg-black/{n}' for n in (50, 60, 70, 80)]
ON = ','.join(f'[class~="{esc(t) if "/" in t else t}"]' for t in solid)
ON = ON.replace('\\/', '/')  # 属性セレクタの中では、/ のエスケープは要らない
rule(f'{P} :is({ON}) .text-white, {P} .text-white:is({ON})', 'color:#ffffff')
rule(f'{P} :is({ON}) :is(.text-gray-100,.text-gray-200,.text-gray-300), {P} :is(.text-gray-100,.text-gray-200,.text-gray-300):is({ON})', 'color:#e5e7eb')
rule(f'{P} :is({ON}) .hover\\:text-white:hover, {P} .hover\\:text-white:hover:is({ON})', 'color:#ffffff')

# ---------- クラスを使わず、独自の CSS で色を決めている部品 ----------
rule(f'{P} body:not([class*="bg-"])', 'background-color:#f3f4f6;color:#111827')
# ヘッダー・サイドバー(public/js/tube.js)
rule(f'{P} .wkt-hdr', 'background:#ffffff;color:#111827;box-shadow:0 1px 0 #e5e7eb')
rule(f'{P} .wkt-brand', 'color:#111827')
rule(f'{P} .wkt-search-btn, {P} #wktMenuBtn, {P} .wkt-nav-x', 'color:#4b5563')
rule(f'{P} .wkt-search-btn:hover, {P} #wktMenuBtn:hover, {P} .wkt-nav-x:hover', 'background:#e5e7eb;color:#111827')
rule(f'{P} #wktNav', 'background:#ffffff;border-right-color:#e5e7eb')
rule(f'{P} .wkt-nav-head', 'color:#111827')
rule(f'{P} .wkt-nav-link', 'color:#374151')
rule(f'{P} .wkt-nav-link:hover', 'background:#f3f4f6;color:#111827')
rule(f'{P} .wkt-nav-link[aria-current=page]', 'background:#e5e7eb;color:#111827')
rule(f'{P} .wkt-nav-sep', 'background:#e5e7eb')
rule(f'{P} #wktNav a:focus-visible, {P} #wktNav button:focus-visible, {P} #wktMenuBtn:focus-visible, {P} .wkt-search-btn:focus-visible', 'outline-color:#2563eb')
# 動画ページのプレイヤー下の道具(public/js/wkt-player.js)
rule(f'{P} .wkt-px', 'background:#ffffff;color:#1f2937;box-shadow:0 0 0 1px rgba(17,24,39,.08)')
rule(f'{P} .wkt-px button, {P} .wkt-px select', 'background:#e5e7eb;color:#111827')
rule(f'{P} .wkt-px button:hover, {P} .wkt-px select:hover', 'background:#d1d5db')
rule(f'{P} .wkt-px button[aria-pressed=true]', 'background:#2563eb;color:#ffffff')
rule(f'{P} .wkt-px-pos', 'color:#4b5563')
rule(f'{P} .wkt-px-banner', 'background:#dbeafe;border-color:#93c5fd;color:#1e3a8a')
rule(f'{P} .wkt-px-banner button.sub', 'background:#e5e7eb;color:#111827')
rule(f'{P} .wkt-px-menu', 'background:#ffffff;border-color:#d1d5db')
rule(f'{P} .wkt-px-menu button', 'color:#111827')
rule(f'{P} .wkt-px-menu button:hover', 'background:#e5e7eb')
rule(f'{P} .wkt-px-menu button[aria-current=true]', 'background:#2563eb;color:#ffffff')
# 動画ページ・エラー画面
rule(f'{P} .toolbar', 'background:rgba(255,255,255,.97);color:#111827;box-shadow:-4px 0 16px rgba(17,24,39,.15)')
rule(f'{P} .expand-sidebar-btn, {P} .toggle-btn', 'background:#e5e7eb;color:#111827')
rule(f'{P} .tab-button.ac, {P} .tab-button.active', 'background-color:#d1d5db;color:#111827')
rule(f'{P} .faq-content a', 'color:#2563eb')
rule(f'{P} .description a', 'color:#2563eb')
# ホーム・ツール一覧(views/tube/home.ejs, views/tools/home.ejs)
rule(f'{P} .hdr-btn', 'color:#374151')
rule(f'{P} .hdr-btn:hover', 'background-color:#e5e7eb;color:#111827')
rule(f'{P} .hero-section', 'background-color:#e0e7ef')
rule(f'{P} .hero-section .searchbox, {P} .searchbox:not(.bg-gray-700)', 'background-color:#ffffff;color:#111827;box-shadow:0 0 0 1px #d1d5db')
rule(f'{P} .searchbox::placeholder', 'color:#6b7280')
rule(f'{P} .hero-section .searchbox:focus, {P} .searchbox:not(.bg-gray-700):focus', 'background-color:#ffffff;box-shadow:0 0 0 2px #3b82f6')
rule(f'{P} .quick-pill', 'background-color:#ffffff;color:#374151;box-shadow:0 0 0 1px #d1d5db')
rule(f'{P} .quick-pill:hover', 'background-color:#e5e7eb;color:#111827')
rule(f'{P} .home-note', 'background-color:#ffffff;border-color:#d1d5db;color:#374151')
rule(f'{P} .home-note button', 'color:#6b7280')
rule(f'{P} .home-note button:hover', 'background-color:#e5e7eb;color:#111827')
rule(f'{P} .home-h2, {P} .app-title, {P} .app-card h3', 'color:#111827')
rule(f'{P} .app-card', 'background-color:#ffffff;border-color:#d1d5db')
rule(f'{P} .app-card:hover', 'border-color:#3b82f6;box-shadow:0 4px 10px rgba(17,24,39,.12)')
rule(f'{P} .app-desc, {P} .app-card p, {P} footer', 'color:#4b5563')
rule(f'{P} footer', 'background-color:#e5e7eb')

# ---------- ホーム左上のアクセスカウンター(外部サービスの画像) ----------
# 画像のURLが darkmode=auto だと、画像の中に「端末がダークのとき brightness(.6) で暗くする」指定が入っている
# (journey-ad/Moe-Counter の utils/themify.js)。端末がダークで、サイトがライトのときだけ、暗くなった分(1/0.6)を戻す。
# サイトがダークのときは何もしない(今までどおり)。画像のURLは変えない(開くたびに数が増えるため)
rules.append('@media (prefers-color-scheme: dark){' + f'{P} .wkt-counter{{filter:brightness(1.6667)}}' + '}')

# ---------- 切り替えボタン(ライト・ダーク共通) ----------
BUTTON = '''.wkt-theme-btn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:2.5rem;height:2.5rem;border:0;border-radius:.5rem;background:none;color:#d1d5db;cursor:pointer;padding:0}
.wkt-theme-btn:hover{background:#374151;color:#fff}
.wkt-theme-btn:focus-visible{outline:2px solid #60a5fa;outline-offset:2px}
.wkt-theme-btn svg{pointer-events:none}
.wkt-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
html[data-wkt-theme="light"] .wkt-theme-btn{color:#4b5563}
html[data-wkt-theme="light"] .wkt-theme-btn:hover{background:#e5e7eb;color:#111827}
html[data-wkt-theme="light"] .wkt-theme-btn:focus-visible{outline-color:#2563eb}'''

head = '''/* ライト/ダークの切り替え用の CSS (tools/build_theme_css.py で作っている。直接は直さない)。
   ライトのときだけ(html[data-wkt-theme="light"])、暗い色のクラスを明るい色に差し替える。ダークのときは何も上書きしない。 */
'''
out = head + BUTTON + '\n' + '\n'.join(rules) + '\n'
dst = os.path.join(sys.argv[1], 'public/css/wkt-theme.css')
open(dst, 'w', encoding='utf-8', newline='\n').write(out)
print(len(rules), '規則', len(out), 'バイト ->', dst)
