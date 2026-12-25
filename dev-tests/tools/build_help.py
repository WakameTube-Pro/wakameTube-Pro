import re,sys,html
base=sys.argv[1]
src=open(base+'/../wkthelp.before.ejs',encoding='utf-8').read()

# ---- 既存のFAQを取り出す (タイトル -> 本文HTML)
a=src.index('<div class="space-y-4" id="app-list">')
b=src.index('<script>\n    $(document).ready')
body=src[a:b]
parts=body.split('<div class="faq-item bg-gray-800 rounded-lg shadow-md">')[1:]
old={}
order=[]
for p in parts:
    t=re.search(r'<span class="faq-title">(.*?)</span>',p,re.S).group(1).strip()
    i=p.index('<div class="faq-content')
    i=p.index('>',i)+1
    c=p[i:]
    c=re.sub(r'\s*</div>\s*</div>\s*(</div>\s*</div>\s*)?$','',c.rstrip()) if False else c
    # 末尾の「本文の</div>」「項目の</div>」を外す
    c=c.rstrip()
    for _ in range(2):
        assert c.endswith('</div>'),(t,c[-60:])
        c=c[:-6].rstrip()
    old[t]=c.strip('\n')
    order.append(t)
assert len(old)==len(order)==31,(len(old))

def faq(title,content):
    return f'''      <div class="faq-item bg-gray-800 rounded-lg shadow-md">
        <button class="faq-btn w-full text-left px-6 py-4 flex justify-between items-center text-lg font-medium text-gray-200 hover:text-gray-100 focus:outline-none focus:ring-2 focus:ring-indigo-500" aria-expanded="false">
          <span class="faq-title">{title}</span>
          <svg class="h-6 w-6 transform transition-transform duration-200 faq-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path>
          </svg>
        </button>
        <div class="faq-content px-6 py-4 hidden bg-gray-700 text-gray-300">
{content}
        </div>
      </div>
'''

SCRATCH='<a href="https://scratch.mit.edu/users/ZZzzzzNN/" target="_blank" rel="noopener noreferrer">ZZzzzzNN</a>'

# ---- 書き換える項目 / 新しい項目 (本文)
new={}
new['ライト・ダークモードを切り替えたい']='''          <p>画面の右上（ホームやログイン画面でも右上）の<strong>丸いボタン</strong>で、画面の色を切り替えます。押すたびに、<strong>ダーク（月）→ ライト（太陽）→ 自動（画面のマーク）</strong>の順に変わります。<br><br>
          <strong>- ダーク</strong>: 今までの暗い画面です。初めての人は、これになっています<br>
          <strong>- ライト</strong>: 明るい画面です<br>
          <strong>- 自動</strong>: パソコンやスマホの設定（ライト・ダーク）に合わせます。端末の設定を変えると、すぐ追いかけます<br><br>
          選んだ色は、このブラウザに覚えられます。別のタブで切り替えても、開いているタブに伝わります。ゲームや、他のサイトを取り込んだ画面の色は変わりません。</p>'''
new['連続再生・続きから再生']='''          <p><strong>続きから再生</strong>: 動画を途中まで見ると再生位置を覚えて、次に開いたときに続きから再生します（「最初から」を押すと戻せます）。見た位置は<a href="/wkt/cl/history">再生履歴</a>・<a href="/wkt/cl/fav">お気に入り</a>の赤いバーで分かります。覚えているのはこのブラウザの中だけで、直近300本までです。<br><br>
          <strong>連続再生</strong>: 動画が終わると5秒後に次の動画へ進みます（その間に「キャンセル」できます。プレーヤーの下の「連続再生」のチェックでオフにできます）。再生リストの「▶ 全て再生」から始めたときは再生リストの順に、それ以外は関連動画の先頭へ進みます。<br>
          通常・Education・Nocookieのどの再生方法でも使えます（EducationとNocookieはYouTube側の仕様で動かないことがあります）。<br><br>
          <strong>ホームの「続きから見る」</strong>: 途中まで見た動画が、見た順に最大6本まで、ホームに出ます。押すと、その位置から再生します。見終わった動画や、見はじめてすぐの動画は出ません。</p>'''
new['通常再生: 最初に使うサーバーと画質を決めたい']='''          <p>ホームや動画ページの「<strong>再生方法</strong>」の設定で「通常」を選ぶと、<strong>通常のときの設定（サーバーから取得）</strong>が出ます。<br><br>
          <strong>サーバーの優先順位</strong>: 「↑」「↓」で並べ替えます。いちばん上のサーバーを最初に使い、再生できないときは上から順に切り替えます。<br>
          <strong>最初に選ぶ画質</strong>: 「おまかせ」「いちばん高画質」「1080p」〜「144p」から選べます。その画質が無い動画では、いちばん近い画質になります。「おまかせ」は、これまでどおり音声つきの画質があればそれを選びます。<br><br>
          変更は「保存」を押すと反映され、このブラウザに覚えます。「初期設定に戻す」で元に戻せます。動画ページの「サーバーを変える」「画質を選択」で、その動画だけ別のものにすることもできます。<br><br>
          <strong>映像と音声のずれ</strong>: 高い画質（720pなど）は、映像と音声が別々のファイルで届くので、ごくわずかにずれることがあります。このサイトは、映像に合わせて音声を常に直し続けます（ずれが0.03秒以内なら直しません。耳では分かりません）。映像が読み込み待ちで止まったときは、音声も止まって、再開するときに位置を合わせます。それでもずれが続くときは、「統合に切り替える」という案内が出ます。<strong>「音声つき」の画質（統合）は、映像と音声が1つのファイルなので、ずれません</strong>（360pまで）。</p>'''
new['通常再生: 再生できないときの自動切替']='''          <p>通常再生で動画を読み込めないと、次の順に自動で切り替えます。<br>
          ① 同じサーバーの別の画質（最大3回）<br>
          ② 別のサーバー（再生方法の設定で決めた優先順位の順に。決めていなければ、初期の順に）<br>
          ③ Education再生<br>
          どれでも再生できなかったときは「すべての方法で再生できませんでした」と表示されます。時間をおいてから、もう一度開いてみてください。<br>
          サーバーが動画を取得できずに「動画を取得できません」の画面になったときも、3秒後に次のサーバー（最後はEducation再生）へ自動で進みます。止めたいときは「止める」を押してください。</p>'''
new['ショート動画が見たい']='''          <p>わかめtube Pro の<a href="/wkt/shorts">ショート</a>の画面で、上にスワイプ（または ▼ ボタン、↓ キー）すると、次のショート動画が続けて出てきます。最初は音が消えているので、「🔇 音を出す」を押してください。再生できないときは、右上で再生方法（Education / nocookie）を切り替えてください。</p>'''
new['通常再生: キーボードショートカット']='''          <p>動画ページでは、次のキーが使えます（文字を入力している間は無効です）。<br><br>
          <strong>Space / K</strong>: 再生・一時停止<br>
          <strong>← / J</strong>: 10秒戻る　<strong>→ / L</strong>: 10秒進む<br>
          <strong>0〜9</strong>: 動画の0%〜90%の位置へ<br>
          <strong>M</strong>: ミュート　<strong>F</strong>: 全画面　<strong>I</strong>: ピクチャーインピクチャー<br>
          <strong>&lt; / &gt;</strong>: 再生速度を下げる / 上げる<br>
          <strong>A</strong>: A-Bループ（A点 → B点 → 解除）<br>
          <strong>C</strong>: 字幕メニュー<br>
          <strong>Shift+N / Shift+P</strong>: 次の動画 / 前の動画<br>
          <strong>?</strong>: この一覧を表示</p>'''
new['通常再生: 再生速度・PiP・A-Bループ']='''          <p>プレーヤーの下のバーから使えます。<br>
          <strong>- 再生速度</strong>: 0.5倍〜3倍。選んだ速度は次の動画でも引き継がれます<br>
          <strong>- PiP</strong>: 動画を小さい別ウィンドウにして、ほかのページを見ながら視聴できます<br>
          <strong>- A-Bループ</strong>: A点とB点の間をくり返し再生します。ボタンを押すたびに A点 → B点 → 解除 と進みます<br>
          <strong>- 音量</strong>: 音量とミュートも次の動画に引き継がれます<br>
          <strong>- 位置をコピー</strong>: 「🔗 位置をコピー」を押すと、いま見ている位置から再生できるリンクをコピーします。人に送ったり、あとで開いたりできます（Education・Nocookieでも使えます）<br>
          <strong>- メディアキー</strong>: キーボードのメディアキー、イヤホンのボタン、スマホのロック画面から、再生・一時停止・10秒移動・前後の動画ができます（通常再生）。ロック画面には動画のタイトルが出ます</p>'''
new['通常再生: 字幕を表示したい']='''          <p>字幕のある動画では、プレーヤーの下に「💬 字幕」ボタンが出ます。言語を選ぶと表示されます（日本語の字幕がない動画では、日本語への自動翻訳を選べることもあります）。<br><br>
          <strong>ボタンが出ない動画</strong>は、字幕がないか、字幕の取得が制限されています。その場合は<strong>Education再生</strong>に切り替えてみてください。YouTube標準の字幕ボタン（CC）が使えます。</p>'''
new['検索の絞り込み・並べ替え']='''          <p>検索結果の上のバーで、<strong>種類</strong>（動画・チャンネル・再生リスト・ライブ）、<strong>アップロード日</strong>、<strong>長さ</strong>、<strong>並び順</strong>を選べます。選ぶとすぐに検索し直します。「リセット」で全部解除できます。</p>'''
new['動画の説明欄のリンクについて']='''          <p>動画ページの説明欄にある URL は、<strong>最後まで</strong>リンクになります。YouTube では長い URL が「https://example.com/abc…」のように途中で省略されて表示されますが、わかめtube Proでは省略されない元のアドレスを取り出して表示します。クリックするとその URL が新しいタブで開きます。<br>
          URL 以外の文字は、リンクにはなりません。<br><br>
          <strong>時刻のリンク</strong>: 説明欄に「1:23」「1:02:03」のような時刻があると、リンクになります。押すと、ページを開き直さずに、その位置へ移動して再生します（通常・Education・Nocookieのどれでも）。</p>'''
new['検索結果をもっと表示したい']='''          <p>検索結果の一番下の「<strong>もっと読み込む</strong>」を押すと、続きがその下に追加されます。ページは読み込み直されないので、見ていた位置はそのままです。<br>
          ボタンが画面の近くまで来ると<strong>自動で読み込む</strong>ので、そのまま下へスクロールしていけば続きが出てきます（自動で続けて読み込むのは5回までで、そのあとはボタンを押すと続きます）。すでに表示した動画は、重ねて出ません。<br>
          続きを取れなかったときや、しばらく放置して続きの有効期限（約20分）が切れたときは、ボタンの文が「ページを読み込み直す」に変わります。押すと、次のページ分までをまとめて表示し直します。</p>'''
new['再生履歴']='''          <p><a href="/wkt/cl/history">再生履歴</a>はブラウザのローカルストレージに保存されるため、履歴情報はサーバーに保存されません。<strong>最新の100件まで</strong>保存され、古いものから消えます。削除された履歴の復元は不可能です。<br>
          上の入力欄でタイトルやチャンネル名から絞り込めます。動画の下の赤いバーは、どこまで見たかを表しています。</p>'''
new['お気に入り']='''          <p><a href="/wkt/cl/fav">お気に入り</a>はブラウザのローカルストレージに保存されるため、お気に入り情報はサーバーに保存されません。削除されたお気に入りの復元は不可能です。何件でも登録できます。再生ページのチャンネルの横の星ボタンを押すことで登録できるよ。<br>
          入力欄での絞り込み、並び順（追加が新しい順・古い順・タイトル順）の変更ができます。各カードの「📁」ボタンで<strong>フォルダ</strong>に分けておくこともでき、上のフォルダ欄で絞り込めます。</p>'''
new['履歴・お気に入りのバックアップ']='''          <p>再生履歴・お気に入り・検索履歴・再生の続きは、<strong>このブラウザの中にだけ</strong>保存されています。ブラウザや端末を変えるとき、ブラウザのデータを消す前には、<a href="/wkt/cl/history">再生履歴</a>または<a href="/wkt/cl/fav">お気に入り</a>ページの「⬇ バックアップ」でファイルに保存しておくと安心です。<br>
          新しい環境では「⬆ 読み込み」でそのファイルを選びます。読み込みは今あるデータに<strong>足すだけ</strong>で、消えることはありません。</p>'''
new['関連動画が表示されません']='''          <p>関連動画は、動画ページのサイドバーに表示されます（2025/03/26に復活しました）。連続再生の次の動画にも使われます。表示されないときは、ページを開き直してみてください。</p>'''
new['Proxyが欲しい']='''          <p><a href="/tools">プロキシ＆ツールページ</a>にあります。</p>'''
new['ゲームを増やして']='''          <p>2026/03/29に増やしました。</p>'''
new['正直わかめtube Proよりも好きなYouTubeサイトがある']='''          <p>それなら<a href="/other">他のYouTubeサイト</a>に行ってみて下さい。見つかるかも？<br>
          開発が終了した本家の「わかめtube」も、そこで紹介しています。</p>'''
new['前のバージョンと何が変わりましたか？']='''          <p>UIが大幅に変わったように見えますが、それ以上にバックエンドが強化されています。あなたには非常に多くの選択肢があります:)<br><br>
          <strong>ver.1.9.10</strong>: ホームの一番上に「NEBULA Virtual Economy」を表示するようにしました<br><br>
          <strong>ver.1.9.9</strong>: ショート動画を、縦にスクロールして次々に見られる画面を追加しました（ホームの「ショート」から）<br><br>
          <strong>ver.1.9.8</strong>: サーバーが YouTube に拒否される環境でも、コメント・関連動画・検索などを予備の取得元から表示するようにしました<br><br>
          <strong>ver.1.9.7</strong>: 冬の雪は、ホームの検索欄に積もった雪をつかんで転がすと雪玉になります。2段、3段と重ねて雪だるまを作れます。切り替えボタンは ❄ です<br><br>
          <strong>ver.1.9.6</strong>: 冬（12月〜2月）は、雪と雪だるまが出ます。ヘッダーの ⛄ でオン／オフできます。ホームの検索欄に積もった雪や雪だるまは、つかんで投げられます<br><br>
          <strong>ver.1.9.5</strong>: クリスマスの季節(12月1日〜25日)は、クリスマスの見た目になります。ヘッダーの 🎄 でオフにできます<br><br>
          <strong>ver.1.9.4</strong>: 最初の1回だけ、アンケートを表示するようになりました<br><br>
          <strong>ver.1.9.3</strong>: 音声がいくつもの言語で用意されている動画では、「音声を選択」が言語ごとに分かれます<br><br>
          <strong>ver.1.9.2</strong>: スリープタイマー、コマ送り（, と . キー）、「/」キーで検索欄へ、「続きから見る」の✕ボタンを追加しました<br><br>
          <strong>ver.1.9.1</strong>: 映像と音声がずれにくくなりました（映像に合わせて音声を常に直します。ずれが続くときは「統合に切り替える」案内が出ます）。ライトモードのとき、ホーム左上のカウンターが暗く見える問題を直しました<br><br>
          <strong>ver.1.9.0</strong>: 画面の色を「ライト／ダーク／自動」で切り替えられるようになりました（右上のボタン）。ほかに、説明欄の時刻（1:23 など）を押すとその位置へ移動、「位置をコピー」でいまの位置のリンクを共有、ホームに「続きから見る」、メディアキー・ロック画面からの操作を追加しました<br><br>
          <strong>ver.1.8.8</strong>: YouTubeから動画の情報（タイトルなど）を取得できなくても、動画を再生できるようにしました（Renderなどで、動画を読み込めなくなることがありました）。取得に失敗した画面でも、次のサーバー、最後はEducation再生へ自動で進みます<br><br>
          <strong>ver.1.8.7</strong>: 通信の暗号化を強めました。画像やプログラムのファイルも含めて、HTTP で来たアクセスは HTTPS に切り替えます。画像ツールの接続先も HTTPS にしました。埋め込みは今までどおり使えます<br><br>
          <strong>ver.1.8.6</strong>: ログインに回数制限をつけました（同じ回線から10分に30回まちがえると、しばらくログインできません）。依存パッケージの版を固定し、SoundCloud まわりの古い部品の脆弱性に対処しました。マイクラの読み込みを軽くしました（圧縮の使い回し）。サイトを設置する人向けに、必須の環境変数（SESSION_SECRET）の説明を README に追加しました<br><br>
          <strong>ver.1.8.5</strong>: ホーム下部の「更新確認用」の比較先を、Plus のリポジトリから、わかめtube Pro 自身のリポジトリに変えました（Plus が更新されても「更新あり」と出なくなります）。ライセンス表記に ZZzzzzNN を追加しました<br><br>
          <strong>ver.1.8.4</strong>: ゲームの「Minecraft HTML Edition」の中身を、GitHub のリポジトリ（WakameTube-Pro/MINECRAFT-HTML_Edition）から取得するようにしました。取得できない間は、これまでどおりサイトの中のファイルで動きます。あわせて説明文を訂正しました（@K_WolFy_ は toka-kun さん本人の Scratch アカウントです。ver.1.8.3 の「2人」は誤りでした）<br><br>
          <strong>ver.1.8.3</strong>: 説明文を更新しました（Plus の開発者の表記。内容は ver.1.8.4 で訂正しました）<br><br>
          <strong>ver.1.8.2</strong>: 説明文を更新しました。わかめtube Pro は、「わかめtube Plus」にはなかった機能を追加していくサイトで、Plus の開発は終わっていません。ヘルプの「わかめtube Plusとの違いは？」と、「わかめtube Proを作ってみたい」のリポジトリの案内（わかめtube Pro 自身のリポジトリに変更）を直しました<br><br>
          <strong>ver.1.8.1</strong>: ツール一覧の「プロキシ」に <strong>Choco-Abema</strong>（ABEMAを見るためのプロキシ）を追加しました。自分でデプロイした Choco-Abema を、新しいタブで開きます（サイトの管理者が <code>ABEMA_URL</code> を設定すると、「開く」ボタンが出ます）。通信は、Choco-Abema が使う中継サーバー（Cloudflare Workers）を通ります。ABEMA の利用規約や、学校・職場のルールは、自分で確認して使ってください<br><br>
          <strong>ver.1.8.0</strong>: チャットに、全体チャットのほかに、利用者どうしが作れる <strong>DM(2人だけ)</strong> と <strong>グループ(複数人)</strong> を追加しました。チャット画面の「部屋」ボタンから、招待コードで作ったり参加したりできます。管理人は、全体チャットとグループは見られますが、DMは一切見られません(一覧にも出ません)<br><br>
          <strong>ver.1.7.0</strong>: 再生方法の設定（「通常」）で、最初に試すサーバーの優先順位と、最初に選ぶ画質を決められるようにしました。再生できないときのサーバーの自動切替も、決めた順に進みます<br><br>
          <strong>ver.1.6.2</strong>: サイトの名称を「わかめtube Pro」にそろえました（名前の後ろの「by ZZzzzzNN」は外しました）。保存してある履歴・お気に入りや、これまでのバックアップは、そのまま使えます<br><br>
          <strong>ver.1.6.1</strong>: サイトの名称を「わかめtube-pro」に変更しました。保存してある履歴・お気に入りや、これまでのバックアップは、そのまま使えます<br><br>
          <strong>ver.1.6.0</strong>: チャットを追加（管理人が設定すると、ホームに出ます）。ルールに同意して入り、通報・非表示・自動のお休みなどで、荒れにくくしています。発言は24時間で消え、IPアドレスは保存しません<br><br>
          <strong>ver.1.5.0</strong>: ツールに「SolidCraft（パラメトリック3D CAD）」を追加。GitHub公式のWeb版をその場で読み込んで表示するので、いつも最新の版が使えます（初回は大きなデータを読み込みます）<br><br>
          <strong>ver.1.4.0</strong>: 検索の「もっと読み込む」を、ページを読み込み直さずに下へ追加していく方式に変更（自動読み込みにも対応）。動画の説明欄の長いURLが、最後までリンクになるように修正。ゲームの「Minecraft HTML Edition」を新しい版に入れ替え<br><br>
          <strong>ver.1.3.1</strong>: ヘルプを章ごとに整理、YouTubeサイト集に本家わかめtubeを追加<br><br>
          <strong>ver.1.3.0 の主な変更</strong><br>
          - 続きから再生、連続再生（再生リストの「全て再生」も）<br>
          - 再生できないときの自動切替、字幕、再生速度・PiP・A-Bループ、キーボードショートカット<br>
          - 検索の絞り込み、履歴・お気に入りの絞り込み、お気に入りのフォルダ、バックアップ<br>
          - Spaceキーで一瞬止まってすぐ再開してしまう不具合の修正、セキュリティの強化</p>'''
new['バージョン表記（ver.a.b.c）の見かた']='''          <p>トップページの下に「ver.a.b.c」の形（例: ver.1.6.2）で表示されます。3つの数字は次の意味です。<br><br>
          <strong>a（メジャー）</strong>: 大きな仕様変更など、以前のバージョンと互換性がなくなるとき（1.2.3 → 2.0.0）<br>
          <strong>b（マイナー）</strong>: 互換性を保ったまま、新しい機能を追加したとき（1.2.3 → 1.3.0）<br>
          <strong>c（パッチ）</strong>: 機能は変えず、不具合の修正や軽微な改善をしたとき（1.2.3 → 1.2.4）<br><br>
          左の数字が上がると、右の数字は0に戻ります。</p>'''
new['問い合わせがしたい']=f'''          <p>わかめtube Proに関する問い合わせは<a href="/blog/b/form">こちら</a>のフォームからお願いします。<br>
          作者のScratchアカウントは {SCRATCH} です。GitHubは <a href="https://github.com/WakameTube-Pro" target="_blank" rel="noopener noreferrer">WakameTube-Pro</a> です。</p>'''
new['問い合わせたのに返ってきません']=f'''          <p>返信するには、あなたのScratchのアカウント名（またはアカウントのリンク）が必要です。フォームに添えて、もう一度送ってみて下さい。返信は作者のScratchアカウント（{SCRATCH}）から行います。
          <br>また、「みれない」「使えない」とだけ書いて送られてきたり、ヘルプを読めば分かることを聞かれてもこっちはどうしようもないのでご了承下さい。</p>'''

new['わかめtube Plusとの違いは？']='''          <p>わかめtube Pro は、「わかめtube Plus」にはなかった機能を追加していくサイトです。ゲームやツールなどが増えています。<br>
          わかめtube Plus の開発は終わっていません（開発者は toka-kun さんです。Scratch のアカウントは @K_WolFy_ です）。Plus のリポジトリは <a href="https://github.com/toka-kun/wkt-Plus" target="_blank" rel="noopener noreferrer">https://github.com/toka-kun/wkt-Plus</a> です。</p>'''
new['わかめtube Proを作ってみたい']='''          <p><strong>ありがとうございます！</strong>GitHubのリポジトリは <a href="https://github.com/WakameTube-Pro/wakameTube-Pro" target="_blank" rel="noopener noreferrer">https://github.com/WakameTube-Pro/wakameTube-Pro</a> にあるので、ForkしてRenderなどにデプロイしてみて下さい！<br>
          アカウントのページは <a href="https://github.com/WakameTube-Pro" target="_blank" rel="noopener noreferrer">https://github.com/WakameTube-Pro</a> です。</p>'''

# ---- 章立て
CATS=[
 ('start','はじめに','基本の使い方と、再生方法の選び方',[
   '基本的な使い方について','動画の再生方法について','おすすめの使い方','履歴を隠したい','ショート動画が見たい','起動が遅いです','ライト・ダークモードを切り替えたい']),
 ('normal','通常再生','ストリームURLを取得して再生する方法。画質・サーバー・エラー',[
   '通常再生: 画質・音質を変更したい','通常再生: 各画質・音質の違いがわからない！','通常再生: サーバーを変更したい','通常再生: 最初に使うサーバーと画質を決めたい','通常再生: 各サーバーの違いがわからない！',
   '通常再生: 「☁️ プロキシ経由で再生」って何？','通常再生: 「エラー: Request failed with status code 503」と出てきた。','通常再生: 「エラー: Request failed with status code 403」と出てきた。',
   '通常再生: 「エラー: timeout of なんちゃらms exceeded」と出てきた。','通常再生: 動画が00:00になって再生できない','通常再生: 再生できないときの自動切替']),
 ('embed','Education・Nocookie再生','YouTubeを埋め込んで再生する方法',[
   'Education、Nocookie再生: 動画が再生できない','Education再生: 「エラーコード: 152-5」が表示される','Nocookie再生: さっきまで普通に使えてたのに急にログインをするように求めてきた']),
 ('player','動画ページの機能','連続再生・ショートカット・字幕など',[
   '連続再生・続きから再生','通常再生: キーボードショートカット','通常再生: 再生速度・PiP・A-Bループ','通常再生: 字幕を表示したい','動画の説明欄のリンクについて','関連動画が表示されません','サイドバーが消えてしまった']),
 ('library','検索・履歴・お気に入り','探す・ためる・引き継ぐ',[
   '検索の絞り込み・並べ替え','検索結果をもっと表示したい','トレンドページ','再生履歴','検索履歴','お気に入り','履歴・お気に入りのバックアップ']),
 ('more','他のサイト・ツール・ゲーム','',[
   '正直わかめtube Proよりも好きなYouTubeサイトがある','Proxyが欲しい','ゲームを増やして']),
 ('about','このサイトについて','バージョンや作り方',[
   '前のバージョンと何が変わりましたか？','バージョン表記（ver.a.b.c）の見かた','わかめtube Plusとの違いは？','わかめtube Proを作ってみたい']),
 ('contact','お問い合わせ','',[
   '問い合わせがしたい','問い合わせたのに返ってきません']),
]
# 取りこぼしと重複のチェック
used=[t for c in CATS for t in c[3]]
assert len(used)==len(set(used)),'重複'
for t in used: assert t in old or t in new,('missing',t)
for t in old:
    assert t in used,('unplaced old item',t)

out=[]
nav=''.join(f'<a href="#cat-{k}" class="px-3 py-1 rounded-full bg-gray-800 hover:bg-gray-700 text-sm text-gray-200 no-underline">{name}</a>' for k,name,_,_ in CATS)
for k,name,desc,titles in CATS:
    items=''.join(faq(t,new[t] if t in new else old[t]) for t in titles)
    d=f'<p class="text-gray-400 text-sm mb-3 -mt-2">{desc}</p>' if desc else ''
    out.append(f'''    <section class="faq-section mt-10" id="cat-{k}">
      <h2 class="text-2xl font-bold mb-4 border-l-4 border-blue-500 pl-4 text-gray-100">{name}</h2>
      {d}
      <div class="space-y-4">
{items}      </div>
    </section>
''')
page_top=src[:src.index('    <div class="space-y-4" id="app-list">')]
page_top=page_top.replace('''    <p class="text-center text-gray-400 text-lg mb-8">
      使い方を書いてるよ。
    </p>''','''    <p class="text-center text-gray-400 text-lg mb-4">
      使い方を書いてるよ。
    </p>
    <nav class="flex flex-wrap justify-center gap-2 mb-2" aria-label="ヘルプの目次">'''+nav+'''</nav>''')
tail='''<script>
    $(document).ready(function() {
      $('.faq-btn').click(function() {
        const content = $(this).next('.faq-content');
        const icon = $(this).find('.faq-icon');
        content.toggleClass('hidden');
        icon.toggleClass('rotate-180');
        this.setAttribute('aria-expanded', String(!content.hasClass('hidden')));
      });
    });
    const searchInput = document.getElementById('search');
    const tools = document.querySelectorAll('.faq-item');
    const sections = document.querySelectorAll('.faq-section');

    searchInput.addEventListener('input', function() {
        const searchText = searchInput.value.toLowerCase();
        tools.forEach(tool => {
            const title = tool.querySelector('.faq-title').textContent.toLowerCase();
            const description = tool.querySelector('.faq-content').textContent.toLowerCase();
            if (title.includes(searchText) || description.includes(searchText)) {
                tool.style.display = '';
            } else {
                tool.style.display = 'none';
            }
        });
        // 1件も残らない章は、見出しごと隠す
        sections.forEach(sec => {
            const any = Array.from(sec.querySelectorAll('.faq-item')).some(i => i.style.display !== 'none');
            sec.style.display = any ? '' : 'none';
        });
    });
</script>


</body>
</html>
'''
page=page_top+'    <div id="app-list">\n'+''.join(out)+'    </div>\n  </div>\n\n'+tail
open(base+'/views/blog/wkthelp.ejs','w',encoding='utf-8').write(page)
print('items:',len(used),'new:',len(new))
