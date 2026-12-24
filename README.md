---
title: わかめtube Pro
emoji: 📺
colorFrom: blue
colorTo: indigo
sdk: docker
pinned: false
---

# わかめtube Proへようこそ！

わかめtube Pro は、**ZZzzzzNN**（Scratch: @ZZzzzzNN／GitHub: [WakameTube-Pro](https://github.com/WakameTube-Pro)）が開発している YouTube 視聴サイトです。もう開発が終了したわかめtubeに [@toka-kun](https://github.com/toka-kun)（Scratch: @K_WolFy_）が改良を加えた「わかめtube Plus」をもとに、**わかめtube Plus にはなかった機能を追加していっています**。Claude を使って拡張しています。YouTube まわりの機能そのものは大きくは変わっていませんが、主にゲーム・ツールが増えています。

わかめtube Plus の開発は終わっていません。

- わかめtubeのレポジトリは[こちら](https://github.com/wakame02/wkt)
- わかめtube Plusのレポジトリは[こちら](https://github.com/toka-kun/wkt-Plus)（開発は続いています）
- わかめtube Proのレポジトリは[こちら](https://github.com/WakameTube-Pro/wakameTube-Pro)
- わかめtube Proのアカウントページは[こちら](https://github.com/WakameTube-Pro)

## Unforkのお知らせ

2025/03/26にUnfork、つまり本家わかめtubeとの切り離しを行いました。2025/03/26以前にこのレポジトリをforkした人は、**[Sync fork]** → **[Discard 〇〇 Commits]** を押して更新して下さい。

## 特徴

- 動画再生の安定化
  - Education
  - ストリーミング再生
- トレンド情報をまた閲覧できるように改善
- その他エラー改善
- 再生の続き・連続再生
  - 動画ごとに再生位置を覚えて、次に開いたとき続きから再生（「最初から」にも戻せます）
  - 再生リストの「全て再生」、動画が終わると5秒後に次の動画へ（キャンセル・オフ可）。再生リスト以外では関連動画の先頭へ進みます（通常再生・Edu再生・nocookie再生のどれでも）
- 再生できないときの自動切替（画質 → サーバー → Education再生の順）。サーバーが動画を取得できない画面でも、3秒後に次へ自動で進む（「止める」で停止）
- プレイヤー強化: 再生速度・PiP・A-Bループ・字幕（使えない動画ではボタンを出さず、Edu再生を案内）・音量の記憶・キーボードショートカット（`?` キーで一覧）
- ライト / ダーク / 自動 の切り替え（右上のボタン。初めてのときは今までのダーク）
- 動画ページの便利機能: 説明欄の時刻（`1:23`）を押すとその位置へ移動・「🔗 位置をコピー」でいまの位置のリンクを共有（`?t=` つき。通常・Edu・nocookie のどれでも）・メディアキー／ロック画面からの操作（通常再生）
- ホームの「続きから見る」（途中まで見た動画を、見た順に最大6本）
- 検索の絞り込み（種類・アップロード日・長さ・並び順）、履歴/お気に入りの絞り込み、お気に入りのフォルダ・並び替え、バックアップ/読み込み
- チャット（任意）: 管理人のパスワードを設定すると使える、荒れにくさを重視した広場（[設定方法](#-チャット任意)）
- 詳しくは[更新ログ](#更新ログ)へ

---

# 🚀 クイックスタート

1. このリポジトリを GitHub で開く
2. 右上の **[Fork]** ボタンをクリック
3. 自分の GitHub アカウントに新しいリポジトリとして作成
4. 作成したプロジェクトをRenderなどにデプロイ！（**ログイン用の環境変数 `SESSION_SECRET` を必ず設定**してください → [ログインの設定](#-ログインの設定環境変数必須)）
5. 僕がこのレポジトリを編集してもRemixしたプロジェクトには自動では反映されないので、最新版にするには **[Sync fork]** → **[Update branch]** ( **[Discard 〇〇 Commits]** が出ていたらそっちを) 押し手動で更新して下さい。

---

## 対応しているデプロイサービス

1. [Render](#-renderでのデプロイ手順) （現在は非推奨）
2. [Railway](https://railway.com/dashboard) （PORTを入力する必要がある場合は8080にして下さい）
3. [Koyeb](https://app.koyeb.com/) （Dockerfileを選択して下さい）
4. [Vercel](https://vercel.com/)
5. [Netlify](https://app.netlify.com/)
6. [StackHost](https://www.stackhost.org/) （環境変数に手動で PORT 3000 を入れて下さい）
7. [SnapDeploy](https://snapdeploy.dev/dashboard)
8. [Replit](https://replit.com/)
9. [Kuberns](https://dashboard.kuberns.com/) （トライアル期間は1週間のみ。2時間で止まるので手動で再起動する必要があります）
10. [Back4App](https://dashboard.back4app.com/apps) （60分間有効なURLを発行できる。Dockerfileを選択して下さい）
11. [Hugging Face Spaces](#-hugging-face-spacesでのデプロイ手順) （YouTubei.jsが使えないので中身のないただの箱になります）

---

### 🛠 Renderでのデプロイ手順

1. [Render](https://dashboard.render.com/) にログインまたは新規登録
2. 「New」 → 「Web Service」 を選択
3. Remixしたわかめtubeのリポジトリを選択
4. 「Environment Variables」で **`SESSION_SECRET`** を追加（32文字以上のランダムな文字列。→ [ログインの設定](#-ログインの設定環境変数必須)）
5. Instance Typeを「Free」にして一番下の完了ボタン的なとこを押す
6. 数分待つと完了です☑️

- 「New」→「Blueprint」でこのリポジトリを選ぶと、`render.yaml` の設定が使われ、`SESSION_SECRET` はランダムな値が自動で作られます（「Web Service」から手で作る場合は、`render.yaml` は読まれないので、手順4で自分で追加してください）。

---

### 🛠 Hugging Face Spacesでのデプロイ手順

1. [Huggind Face](https://huggingface.co/) にログインまたは新規登録
2. 「New Space」を選択
3. Space SDKは「Docker」を選択
4. Docker Templateは「Blank」を選択
5. Space Hardwareは「CPU basic（2 vCPU · 16 GB RAM）」を選択
7. Visibilityは「Public（公開）」か「Private（自分だけ）」を選択
8. 一番下の 「Create Space」 ボタンを押す
9. このあとはファイルをアップロード。下の2つからお好みの方法を選んで下さい。

- ファイルを直接アップロード
  1. ブラウザから直接アップロードするのが一番手っ取り早いです。
  2. 画面上部にある **[Files]** タブをクリックします。
  3. 右上の 「+ Add file」 を押し、「Upload files」 を選択します。
  4. コード一式（Dockerfile, package.json, server.js, その他のフォルダ等） をまとめてドラッグ＆ドロップします。
  5. 画面下部にある 「Commit changes to main」 ボタンを押して保存
 
- GitHubと連携
  1. まずは、GitHubがHFSにコードを書き込めるようにするためのパスワード（トークン）を発行
      - Hugging Faceにログインし、右上のプロフィールアイコンから [Settings] を開く。
      - 左メニューの **[Access Tokens]** → **[Create new token]** を開く
      - 設定を以下のようにして下さい：
        - Token Type: Write
        - Name: GITHUB_SYNC など適当な名前
      - 作成されたトークン（hf_... で始まる長い文字列）をコピー。※この画面を閉じると二度と見られないので注意！
  2. GitHubに合鍵を登録する
      - コピーしたトークンをGitHub側に入力
        - レポジトリの上部タブの **[Settings]** を開く
        - 左メニューの **[Security]** の中にある **[Secrets and variables]** → **[Actions]** をクリック
        - 緑色の **[New repository secret]** ボタンを押します。
        - 以下のように入力して **[Add secret]** を押します：
          - Name: HF_TOKEN
          - Secret: さっきコピーしたHugging Faceのトークンを貼り付け
      - すでに `.github/workflows/sync-hfs.yml.bak` というファイルがあるので、ファイル名を `.github/workflows/sync-hfs.yml` に変更し、コード内の `YOUR_HF_USERNAME` と `YOUR_SPACE_NAME` を自分のものに書き換えて下さい
      - ⚠️ 最後の行の書き換え必須ポイント ⚠️
        - `YOUR_HF_USERNAME` → あなたのHugging Faceのユーザー名（2箇所あります）
        - `YOUR_SPACE_NAME` → 先ほど作ったSpaceの名前（例: wakame-tube-pro）
        - `master:main` → GitHub側が master ブランチで、HFS側が main ブランチの場合の書き方です。（両方 main なら `main:main` でOKです）
 
9. ファイルを保存すると、画面上部の表示が自動的に 「Building」 に変わるので、そのまま数分待ちます。
10. ステータスが緑色の 「Running」 に変われば完了です☑️

---

# 🔑 ログインの設定（環境変数・必須）

このサイトは、最初に認証コードを入れてログインします。ログインには、デプロイ先の「環境変数」に **`SESSION_SECRET`** が必要です。**無いと、ログインできず、サイトに入れません**（ログイン画面に「設定が終わっていません」と出て、サーバーの起動ログにも警告が出ます）。

| 名前 | 必要なとき | 内容 |
| --- | --- | --- |
| `SESSION_SECRET` | **必須** | ログインの印（Cookie）に署名する、秘密の文字列。**32文字以上**のランダムな文字列にします。人に教えない・GitHub に載せない。変えると、ログイン中の全員がログアウトされます |
| `FIRST_FORM` | 任意 | `off` にすると、最初の1回のアンケート(`/form`)を自動で出さなくなります |
| `LOGIN_PASSWORD` | 任意 | 認証コード。未設定なら `wakame`（このリポジトリで公開されているので、人に見られたくないなら、必ず変えてください。長めがおすすめ） |
| `LOGIN_MAX_FAILS` | 任意 | 同じ回線から、まちがえてよい回数（既定 `30`） |
| `LOGIN_FAIL_WINDOW_SEC` | 任意 | まちがいを数える時間（秒。既定 `600` ＝ 10分） |

- 設定する場所は、Render は「Environment」、Railway は「Variables」、Koyeb・Netlify・Vercel は「Environment variables」、Hugging Face Spaces は「Settings」の「Variables and secrets」などです（サービスの画面の名前は変わることがあります）。設定したあとは、再デプロイ（または再起動）が必要です。
- Render の「Blueprint」（`render.yaml`）でデプロイすると、`SESSION_SECRET` はランダムな値が自動で作られます。
- ランダムな文字列の作り方の例: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`（64文字）。
- **回数制限**: 同じ回線（IPアドレス）から、10分のあいだに30回まちがえると、その10分が終わるまで、ログインを受け付けません（正しい認証コードでも断ります）。ログインに成功すると、その回線のまちがいの回数は0に戻ります。回数はサーバーのメモリで数えるので、再起動で消えます。Netlify や Vercel のようなサーバーレスでは、インスタンスごとに別々に数えるため、完全には止められません（あくまで歯止めです）。
- 依存パッケージは、`package.json` で版を固定し、`package-lock.json` も入れてあります（デプロイのたびに、勝手に新しい版が入って壊れることを防ぐため）。`package.json` を変えたら、`npm install` で `package-lock.json` も更新して、一緒に GitHub に載せてください。

---

# 🔒 通信の暗号化（HTTPS）

サーバーと端末の間の通信は、**HTTPS** で暗号化します（設定は不要です）。

- ページ・画像・CSS/JavaScript・画面内の通信・ログインのすべてが対象です。`http://` で来たアクセスは、`https://` へ転送します（308）。
- HTTPS の応答には、`Strict-Transport-Security`（次からは最初から HTTPS を使う）と `Content-Security-Policy: upgrade-insecure-requests`（ページの中の `http://` も HTTPS にして通信する）を付けます。
- **埋め込み（iframe）は今までどおり使えます。** 埋め込む URL は `https://` で書いてください（`http://` でも転送されて表示されますが、最初の1回は暗号化されずに届きます）。
- 転送は、手前のプロキシが `X-Forwarded-Proto` を付けるサービスで働きます。`node server.js` を直接公開した場合は、HTTPS になりません。

暗号化しても守れないこと:

- どのサイト（ドメイン）に接続したかは、通信の途中でも分かります。
- 学校や会社が管理する端末・ネットワークで HTTPS を検査している場合は、管理者に中身が見えます。
- サーバーを置いているサービスの中では、暗号を解いた状態で処理します。

# 📺 Choco-Abema（任意）

ツール一覧の「プロキシ」に、ABEMA を見るためのプロキシ **Choco-Abema** への入口（`/tools/abema`）があります。**Choco-Abema 本体はこのリポジトリに入っていません。** 作者のコードは「使用許諾なし（UNLICENSED）」で、読めない形に変換されており、また「ドメインのいちばん上（`/`）」でしか動かない作りのため、**自分でデプロイした Choco-Abema** を新しいタブで開く形にしています（SolidCraft と同じく「同梱しない」考え方です）。

## 設定（環境変数）

| 名前 | 必要なとき | 内容 |
| --- | --- | --- |
| `ABEMA_URL` | 使うとき（任意） | 自分でデプロイした Choco-Abema の公開URL（`https://〜.onrender.com` など）。`https://` だけが使えます（自分のパソコンでの確認用に、`http://localhost` だけも可）。パスや `?` を付けても無視され、サイトの一番上を開きます。**未設定・正しくない値のときは、「開く」ボタンの代わりに設定の手順を案内**します |

- Choco-Abema 側の準備（fork して Render などにデプロイ）は、Choco-Abema のリポジトリの README のとおりです。このページ（`/tools/abema`）にも手順を載せています。
- ⚠️ 初期設定のままの Choco-Abema は、**自分の公開URLを、作者側の登録サーバー（`link-up-〜.onrender.com`）に自動で送ります**。送りたくないときは、Choco-Abema 側の環境変数 `LINK_REGISTRATION_ENDPOINTS` に `off` を入れてください。
- ⚠️ Choco-Abema は、ほかの人が用意した Cloudflare Workers の一覧を GitHub から取り込み、そのどれかを経由して ABEMA に接続します。ABEMA にログインして使う場合、**Cookie もその経由先を通ります**。広告を消す作りで、ABEMA の利用規約（プロキシ経由のアクセスなど）に触れるおそれもあります。使うかどうかは、自分の責任で決めてください。

---

# 🎮 Minecraft HTML Edition の取得元（任意）

ゲームの「Minecraft HTML Edition」（約30MBの単体HTML。`/game/games/minecraft`）は、[WakameTube-Pro/MINECRAFT-HTML_Edition](https://github.com/WakameTube-Pro/MINECRAFT-HTML_Edition) の **main ブランチ直下の `index.html`** を取得して返します（既定。`https://raw.githubusercontent.com/WakameTube-Pro/MINECRAFT-HTML_Edition/main/index.html`）。

- 取得した中身は、サーバーのメモリに **10分** 覚えます。10分たつと、ETag で「変わっていなければ 304」の確認だけをします。リポジトリを更新すると、**最大15分ほど**で反映されます（このサイトの記憶の10分 ＋ 取得元の `raw.githubusercontent.com` が最大5分キャッシュするため。サーバーの再起動は不要）。gzip 圧縮は、中身ごとに1回だけ作って使い回します（30MBを毎回圧縮しないため。同梱の `minecraft.html` も、1回だけ読んで覚えて、同じように使い回します）。
- 取得できないとき（リポジトリにまだ `index.html` が無い／GitHub に届かない／60秒かかる／HTML ではない／100MB を超える／1KB より小さい）は、**前に取得できた版**、なければこのリポジトリに入っている **`views/game/games/minecraft.html`** を返すので、ゲームは止まりません。失敗したあと60秒は取りに行きません。初回の取得が15秒かかっても終わらないときは、そのリクエストだけ同梱ファイルを返し、取得は裏で続けます。
- どちらを返したかは、レスポンスヘッダー `X-Minecraft-Source`（`github` または `bundled`）で分かります。

| 名前 | 内容 |
| --- | --- |
| `MINECRAFT_SOURCE_URL` | 取得元を変える（任意）。`https://raw.githubusercontent.com/〜` か `https://cdn.jsdelivr.net/gh/〜` だけが使えます（自分のパソコンでの確認用に `http://localhost…` も可）。それ以外の値は無視して既定を使います |
| `MINECRAFT_SOURCE` | `bundled` にすると、GitHub には取りに行かず、いつも同梱ファイルを返します |

- ⚠️ 取得したHTMLは、このサイトと同じ場所（保存データ・ログイン後のページと同じオリジン）で動きます。**取得元のリポジトリに書き込める人は、このサイトで動くコードを書けます。** そのリポジトリの GitHub アカウントは、2段階認証などで守ってください。
- 同梱の `minecraft.html` は、リポジトリの `index.html` で動くことを確かめてから消せば、このリポジトリが約30MB軽くなります（消すと、取得できないときの切り替え先が無くなる点に注意）。

---

# 💬 チャット（任意）

管理人のパスワードを設定すると、ホームに「チャット」が現れます（`/chat`）。**設定が足りないあいだは開かず、「準備中」のままです**（管理人のいないチャットが誤って公開されないように）。

## 設定（環境変数）

| 名前 | 必要なとき | 内容 |
| --- | --- | --- |
| `CHAT_ADMIN_PASSWORD` | 必須 | 管理人ページ（`/chat/admin`）のパスワード。8文字以上。サイトのパスワードとは**別のもの**にし、推測されにくい長めのものに |
| `SESSION_SECRET` | 必須 | 32文字以上（サイトのログインと同じもの） |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | **Netlify・Vercel などサーバーレスでは必須** | 発言の保存先（[Upstash](https://upstash.com/) の Redis を作り、REST の URL とトークンを入れる。Vercel KV の `KV_REST_API_URL` / `KV_REST_API_TOKEN` でも可。Redis 7 以上） |

- Render・Railway・Koyeb・Docker など**常時動くサーバー**なら、Upstash が無くてもサーバーのメモリで動きます（再起動すると発言は消えます）。
- Netlify・Vercel は、リクエストごとに別のプロセスで動くため、メモリでは共有できません。Upstash の設定が無いと、チャットは「準備中」のままです。
- ⚠️ Netlify は、環境変数の値がコードの中の文字列と一致すると、ビルドを失敗させることがあります（`netlify.toml` の `SECRETS_SCAN_OMIT_KEYS` のコメント参照）。`CHAT_ADMIN_PASSWORD` に短い一般的な単語を使わないでください。
- Upstash の無料枠など料金は、Upstash の最新のページで確認してください。使用量の**概算**（実測ではありません）: 画面を開いたままの1人あたり、多くて1時間に約2,400コマンド（動きが無いと間隔が延び、タブが隠れていると約700）。発言1通あたり約10コマンド。

## 荒れを防ぐ仕組み

- **入口**: ルールに同意しないと入れない / 名前の検査（「管理人」などのなりすまし語・URL・個人情報・暴言は不可） / 名前のうしろに端末ごとの目印（`#a3f9`）が付き、同じ名前でも別人だと分かる / 名前変更は5分に1回 / 同じ回線から短時間に新しい端末を作りすぎない
- **発言**: 200文字・3行まで / URL・連絡先交換への誘い・個人情報・パスワードらしきものは送れない / 暴言・差別語・性的なことばは送れず警告 / 軽い悪口は「言い方、だいじょうぶ？」と一度確認 / 連投・同じ内容の連投を止める / 入って3分は8秒に1回
- **自動**: 警告が3回たまると5分お休み（繰り返すと30分→3時間）/ 止められ続けると2分お休み / 荒れ度が上がると5分間だけ自動で「ゆっくりモード」
- **周りの目**: 発言の「⋯」から通報（別々の人が3人で自動的に隠れる。管理人が戻した発言は隠れない）/ 見たくない人を自分だけ非表示
- **管理人**（`/chat/admin`）: 発言の非表示・復活 / 端末ごとのお休み（期限つき）/ ゆっくりモード・チャットの一時停止 / 使えないことばの追加 / お知らせ / 全消去
- **記録**: 発言は直近200件・24時間で消える。IPアドレスは保存しない（日替わりの鍵でハッシュ化した値を、1時間以内だけカウンターに使う）

⚠️ 端末の目印はブラウザの保存データなので、消されると別の端末になります。仕組みだけで荒れを完全に防ぐことはできません。管理人の目と通報で補ってください。ことばのリストは完全ではなく、短いことばは誤検出を避けるために控えめにしてあります。

---

# 更新ログ

- 2025/10/24 - Education再生を復活
- 2025/12/06 - トレンド機能を復活
- 2025/12/09 - Education再生時のエラーを修正
- 2026/01/22 - トレンドページのUIを改善
- 2026/01/27 - Koyebでのデプロイに対応
- 2026/01/28 - チョコのレポジトリをパクってVercelとCodeSandboxでのデプロイに対応
- 2026/02/16 - Invidiousを更新、安定性が増したはずです。
- 2026/02/22 - Educationのパラメーターを一旦全7種のパラメーターを取得し、Toka_Kun_-1のみ使うように変更
- 2026/02/23 - Educationのパラメーターをもう2種類取得するように変更、Nocookie再生時のパラメーターを微調整、Railwayでデプロイすると動画ページの関連動画から検索したときにエラーが出る問題を改善
- 2026/03/01 - 動画を投稿していないチャンネルのページを開けない問題を改善
- 2026/03/02 - InnerTubeのエラー関連（特にVercel）を改善
- 2026/03/06 - これまでは360pでしか視聴できなかった動画も高画質で視聴できるようにInvidiousからWebMだけではなくMP4も取得するように変更
- 2026/03/07 - Invidious APIに加え、SiaTube API、YuZuTube API、XeroxYT-NT API、MIN-Tube2 APIを追加、トレンドを複数取得し表示するように変更、しあtubeとXeroxYT-NTを追加
- 2026/03/08 - Wista Stream APIを追加
- 2026/03/19 - Re: LABO5、YouTube 埋め込み再生ツールを追加
- 2026/03/23 - 音質を選択できるように改良、KatuoTube APIを追加、サーバーごとにタイムアウト、使用するインスタンスを選択する仕組みを改善
- 2026/03/24 - 取得ロジックを改善、シークレットモード（つまり about:blankで開く機能）を追加
- 2026/03/25 - ヘルプページを更新、シークレットモードをデフォルトでオンに変更
- 2026/03/26 - 関連動画表示機能を復活、Replitでのデプロイに対応、再構成に伴いUnforkを実施
- 2026/03/28 - 720p60が取得できなくなっていたので復活
- 2026/03/29 - 問い合わせフォームを埋め込みに変更、[Japanese-Web-NEXT-free](https://gitlab.com/Hikari_5544-1/japanese-web-next-free) からゲームをパクった
- 2026/03/30 - ゲームを追加、ストリーミングURL取得を改善、プロキシを追加
- 2026/04/01 - Invidious APIの使用時に標準ストリームがうまく取得できていなかった問題を修正
- 2026/04/07 - キャッシュを確認してサーバーを自動選択するように変更
- 2026/04/08 - Renderでのデプロイができなくなっていたので修正
- 2026/04/20 - Wista、MIN-Tube-Pro、YouTube Plus+追加
- 2026/04/25 - SenninTube Plus API追加
- 2026/04/28 - 検索ページ、関連動画の動画カードを見やすく改良
- 2026/04/30 - コラボレーションに対応、関連動画の動画カードが手前に飛び出さないように修正、ゲームを修正、サーバーのヘルスチェックを追加、埋め込み再生時はデフォルトでループ再生するように変更
- 2026/05/01 - サムネイル画像に、指定した画質がなかったときのフォールバックを追加、お気に入りボタンを復活、あとはいろいろ微調整
- 2026/05/03 - いろいろ微調整
- 2026/05/18 - Netlifyへの対応
- 2026/05/20 - プロキシの追加、Netlifyでもサムネが表示されるようになった（はず）。
- 2026/05/28 - コラボレーションに完全対応
- 2026/05/29 - AceThinker APIを追加
- 2026/06/03 - 動画ページのレイアウトを微調整、トレンドページを改善
- 2026/06/04 - 一応モバイルに対応
- 2026/06/06 - トレンドにShell Shockersを追加、その他色々改善
- 2026/06/09 - 主にVercel、Netlify向けに検索を改善、プロキシを追加
- 2026/06/12 - あまりにもアクセスが多く、特にF5連打のせいでサーバーとAPI両方の負荷がエグかったのでキャッシュロジックをめちゃくちゃ改善しました。これで読み込みを爆速＆サーバーの負荷を半減させることに成功しています。
- 2026/06/18 - ちゃんとできてなかったのでNetlifyでサムネイルが表示されるように修正。
- 2026/06/25 - Nodeのバージョンを24に更新、Replitでデプロイできなくなっていたので修正
- 2026/06/27 - チャンネルページを改善、再生リストページを追加、各ページの微調整
- 2026/06/28 - ゲーム・ツールを追加、うおtube、仲良しtubeを追加、ニュースを追加
- 2026/06/29 - ニュースページを改善
- 2026/06/30 - NetlifyでYouTubei.jsが使えなくなっていたので修正
- 2026/07/02 - プロキシでの再生が可能になりました。
- 2026/07/03 - 通常再生時、再生速度を変えたら音声もついてくるように修正。AIを使えるように改修して実装。画像プロキシツールを追加。
- 2026/07/11 - チャンネルページを改善
- 2026/07/16 - サーバー選択ロジックを改善、リモートキャッシュはトレンド動画のみに変更、再生履歴は100件まで保存できるように変更
- 2026/07/18 - サーバー選択ロジックを改善、ゲームを大量追加
- 2026/07/24 - しあtubeを更新、APIを色々整理
- 2026/07/27~29 - 細かいところをいろいろ改善
- 2026/07/30~31 - Invidious API、SiaTube APIの形式変更への対応を完了
- 2026/08/05 - 復活する見込みのないAPIを削除
- 2026/08/08 - エラー画面を修正
- 2026/08/14 - 取得ロジックを変更
- 2026/08/18 - StackHostでのデプロイに対応、サーバーロジックを改善
- 2026/08/20 - 稼働状況一覧ページを復活
- 2026/08/25 - 稼働状況一覧ページを改善、サーバーロジックを改善
- 2026/08/27 - サーバーロジックを改善、ytsrを日本語に
- 2026/09/02 - チャンネルページの再生リスト、リリースの画像が壊れる問題を修整
- 2026/09/15 - チャンネルページの画像を修正、ゲームを追加、AIを更新
- 2026/09/19 - いろいろ微調整
- 2026/10/02 - ゲームを更新
- 2026/10/03 - いろいろ微調整
- 2026/10/04 - 動画ページから直接ダウンロードが可能に
- 2026/10/05 - いろいろ微調整
- 2026/10/07 - いろいろ微調整
- 2026/10/09 - テレビのプレイヤーを改善
- 2026/10/10 - Edu再生時にパラメーターを選択できるように改善
- 2026/10/14 - いろいろ改善
- 2026/10/15 - youtubei.js周辺を改善
- 2026/10/21 - youtubei.js周辺を改善
- 2026/10/22 - 微調整
- 2026/10/24 - Vercel/Netlifyでyoutubei.jsの動作が不安定だったのを改善
- 2026/10/25 - テレビ等をいろいろ改善
- 2026/10/26 - いろいろ微調整
- 2026/10/28 - 全てyoutubei.jsに、ytsr/ytplはフォールバックのみに変更
- 2026/10/29 - 検索、稼働状況一覧ページを改善、ytplを削除
- 2026/10/30 - チャンネルや再生リストも保存されるようにお気に入り/閲覧履歴ページを改善、AceThinker復活、その他微調整
- 2026/10/31 - 微調整
- 2026/11/02 - Rapid API（キーは各自で）を追加、微調整
- 2026/11/04 - 動画ページからもチャンネルのお気に入りが可能に
- 2026/11/06 - コメントのUIを改善
- 2026/11/07 - Xを閲覧できる機能を追加、セキュリティを強化
- 2026/11/09 - Xで一番上にベストポストが表示されるように。Invチェッカーを改善
- 2026/11/14 - 外部サイトからとんできても開けるように修正
- 2026/11/27 - UIを改善
- 2026/11/30 - 動画ページのUIを改善、検索を最新の形式に更新
- 2026/12/03 - テレビの設定（画質や音声）を改善
- 2026/12/06 - Twitchを追加
- 2026/12/12 - **ver.1.3.0** 新機能: 続きから再生・連続再生(通常/Edu/nocookie)・再生失敗時の自動切替・プレイヤー強化(速度/PiP/A-Bループ/字幕/ショートカット)・検索の絞り込み・履歴/お気に入りの整理とバックアップ。不具合修正: Spaceキーで一瞬止まってすぐ再開する、再生エラー処理が動いていない、nocookie再生のURL、ほか。セキュリティ修正(XSS・SSRFなど)。お問い合わせをMicrosoft Formsの埋め込みに変更
- 2026/12/12 - **ver.1.3.1** ヘルプを章ごとに整理して、新機能の説明・バージョンの見かた・Scratchアカウントを追加。YouTubeサイト集に本家わかめtubeを追加
- 2026/12/12 - **ver.1.4.0** 検索の「もっと読み込む」を、ページを読み込み直さず続きを下に追加する方式に変更(ボタンが近づくと自動で読み込み・重複を除去・期限切れや失敗時は従来のページ移動に戻る)。動画の説明欄の長いURLが、省略されずに最後までリンクになるように修正。ゲームの「Minecraft HTML Edition」を、このサイト内に収録した新しい版(約30MBの単体HTML)に入れ替え。ヘルプに説明を追加
- 2026/12/12 - **ver.1.5.0** ツールに「SolidCraft(パラメトリック3D CAD)」を追加。サイトにはファイルを置かず、GitHubの公式Web版(docs.solidcraft.io)を開くたびにそのまま読み込んで表示するため、常に最新のリリースになる(安定版/先行版/開発版の切り替え、別タブで開くボタン、初回は80MB以上読み込む旨の注意つき)。別オリジンのiframe内ではファイルの保存/読み込みダイアログが使えないので、保存は別タブで行う。ヘルプにバージョン履歴を追加
- 2026/12/13 - **ver.1.6.0** チャットを追加(任意。`CHAT_ADMIN_PASSWORD` を設定すると使える。Netlify・Vercel では保存先に Upstash Redis が必要。設定が足りないあいだは「準備中」のまま)。荒れ防止: ルール同意・名前の検査と端末の目印・URLや個人情報や連絡先交換の禁止・暴言の警告と自動のお休み・軽い悪口の確認・連投の制限・荒れ度による自動ゆっくりモード・通報による自動非表示・見たくない人の非表示・管理人ページ(非表示/お休み/ゆっくりモード/停止/ことば/お知らせ/全消去)・発言は24時間で消えIPは保存しない。ヘルプにバージョン履歴を追加
- 2026/12/13 - **ver.1.6.1** サイトの名称を「わかめtube-pro」に変更(ホームの見出し・ブラウザのタブ名・共有時の表示・ヘルプ・ゲーム一覧の見出し・README の見出し・render.yaml・package.json など)。利用者の履歴・お気に入りの保存データ、過去のバックアップ、アクセスカウンター、上流(わかめtube Plus)のクレジット・ライセンスの表記は、変更していない。チャットの予約名に「わかめtube-pro運営」を追加
- 2026/12/14 - **ver.1.6.2** サイトの名称を「わかめtube Pro」にそろえ、名称の後ろの「by ZZzzzzNN」を外した(ver.1.6.1 で「わかめtube-pro」にした箇所と同じ場所)。保存データのキー・過去のバックアップ・アクセスカウンター・上流(わかめtube Plus)のクレジットとライセンスの表記は、これまでどおり変更していない。ヘルプにある Scratch アカウントの案内も、そのまま
- 2026/12/15 - **ver.1.6.3** ログイン画面の「認証コード」を、環境変数 `LOGIN_PASSWORD` ではなくコード(`server/auth.js`)に固定で書く方式に変更し、認証コードを `wakame` にした。`LOGIN_PASSWORD` を設定していても使われない(あっても無視する)。`SESSION_SECRET`(32文字以上)は、今までどおり必要
- 2026/12/16 - **ver.1.7.0** 再生方法の設定(「通常」を選んだときだけ出る欄)で、**最初に試すサーバーの優先順位**と**最初に選ぶ画質**を決められるようにした。設定は Cookie(`wktServers` / `wktQuality`)に保存し、保存ボタンを押したときに書く。決めていなければ今までどおり(invidious から、画質は統合があれば統合)。再生できないときのサーバーの自動切替も、決めた順に進む。ホーム・動画ページ・エラー画面・Edu・Nocookie の再生方法の設定画面に共通で出る(`public/js/wkt-prefs.js`)。サーバー側の読み取りと画質の選び方は `server/playback-prefs.js`。ヘルプに項目と版の履歴を追加
- 2026/12/16 - **ver.1.7.1** ホーム左上のアクセスカウンターをリセットした。カウンターは外部サービス(count.getloli.com)の画像で、数字は向こう側に「名前」ごとに保存されている。そのため、`views/tube/home.ejs` の名前を `wkt-plus` から `wakametube-pro-20261216` に変えて、0から数え直すようにした(画像を開くたびに1増える)。もう一度リセットしたいときは、この名前(URLの `@…` と `name=…` の2か所)を別の名前に変える。他の画面のカウンター(`views/other/sia` はSiaTube側のもの)は触っていない
- 2026/12/16 - **ver.1.7.2** 通信を暗号化するようにした。手前のプロキシ(Render/Railway/Koyeb/Vercel/Netlifyなど)が`X-Forwarded-Proto: http`(＝実際の接続が暗号化されていない)と伝えてきたときは、同じ内容を`https://`へ送り直す(308転送。ログイン・ログアウトのようなPOSTも、方式とデータを保ったまま)。すでにHTTPSのときは、`Strict-Transport-Security`を付けて、次回以降もブラウザがHTTPSだけを使うようにする。ヘッダーが無い環境(ローカルでの動作確認・自動テスト)には何もしない。`server.js`の18〜75行(認証・CORSまわり)は変えておらず、追加分はその直後に置いた
- 2026/12/16 - **ver.1.7.3** `/tools`（プロキシ＆ツール）の「プロキシ」欄に「Utopia Proxy」を追加した。HTTP/TCP/SMTPなどを中継できるプロキシのライブラリ(GitHub: https://github.com/utopia-php/proxy。PHP/Swoole製)への案内で、このサイト内で動く機能として組み込んだわけではない(ソースコードを見るだけのリンク。他のカードのような `/tools/emb` 経由の埋め込みではなく、Braveの項目と同じ外部リンク)
- 2026/12/16 - **ver.1.7.4** `/tools`(プロキシ＆ツール)の「その他のツール」欄に「NEBULA Virtual Economy」を追加した。学校アカウント(tanabe.ed.jp)のGoogle Apps Scriptで動くWebアプリで、既存の「AI Chat by Puter.js」「リアルタイム地震監視 RTEM」などと同じ、`/tools/emb?id=neb`経由の**埋め込み**(iframe。戻る・全画面ボタンつきの枠の中に表示)にした。前回(ver.1.7.3)の「Utopia Proxy」は搭載できないPHPライブラリの紹介リンクだったが、今回は依頼どおり「搭載ではなく埋め込み」にしている。埋め込み先のURLは`views/tools/emb.ejs`の`siteMap`に追加
- 2026/12/16 - **ver.1.7.5** README冒頭の紹介文に「わかめtube Proのレポジトリ」(https://github.com/WakameTube-Pro/wakameTube-Pro)を追加し、紹介文も現状(YouTube機能は大きく変わっていないが主にゲーム・ツールが増えている)に合わせて更新した。クレジットにもClaude(Anthropic)を追加(ver.1.5.0以降のゲーム・ツールの多くを作成)。Scratch側の説明文を元にした
- 2026/12/16 - **ver.1.8.0** チャットに、最初からある「全体チャット」のほかに、利用者どうしが作れる **DM(2人だけの部屋)** と **グループ(名前つき・複数人)** を追加した。どちらも「部屋」ボタンから、招待コード(1回使うと消える)で増やす。管理人は「全体チャット」と「グループ」は今までどおり見られるが、**DMは一覧にも出てこず、一切見られない**。部屋ごとに、ゆっくりモードなどの設定も独立。あわせて、ログインの「認証コード」(`server/auth.js`)とチャットの管理人パスワード(`CHAT_ADMIN_PASSWORD`)のどちらも、**環境変数で設定できる**ようにした(`LOGIN_PASSWORD` を設定しなければ、今までどおり `wakame` のまま動く。`CHAT_ADMIN_PASSWORD` はver.1.6.0から環境変数のまま変更なし)。くわしい設計・制限(作れる部屋数の上限など)は引き継ぎ資料を参照
- 2026/12/18 - **ver.1.8.1** ツール一覧の「プロキシ」に **Choco-Abema**(ABEMAを見るためのプロキシ)への入口(`/tools/abema`)を追加。Choco-Abema 本体は同梱せず、自分でデプロイした Choco-Abema の公開URLを環境変数 `ABEMA_URL` に入れると、新しいタブで開くボタンが出る(未設定なら設定の手順を案内)。中継サーバー(Cloudflare Workers)経由・URLの自動登録・規約への注意を画面とREADMEに明記
- 2026/12/18 - **ver.1.8.2** 説明文を更新。わかめtube Pro は「わかめtube Plus になかった機能を追加していくサイト」で、Plus の開発は終わっていないことを README の紹介文に明記し、開発者(ZZzzzzNN)とアカウントページ(https://github.com/WakameTube-Pro)を紹介文・クレジットに追加。ヘルプには「わかめtube Plusとの違いは？」を追加し、「わかめtube Proを作ってみたい」の案内先を Plus のリポジトリから Pro 自身のリポジトリに直した(問い合わせの項目にも GitHub を追記)
- 2026/12/18 - **ver.1.8.3** 説明文を更新。Plus の開発者の表記を追加（内容は ver.1.8.4 で訂正）
- 2026/12/19 - **ver.1.8.4** ゲーム「Minecraft HTML Edition」の中身を、GitHub のリポジトリ（[WakameTube-Pro/MINECRAFT-HTML_Edition](https://github.com/WakameTube-Pro/MINECRAFT-HTML_Edition) の main の `index.html`）から取得するようにした（`server/minecraft-source.js`）。10分は記憶し、あとは ETag で更新の有無だけ確認する。取得できないとき（リポジトリにまだ `index.html` が無い・GitHub に届かない・時間切れ・HTML ではない・大きすぎる）は、前に取得できた版、なければ同梱の `views/game/games/minecraft.html` を返す。環境変数 `MINECRAFT_SOURCE_URL`（取得元を変える）・`MINECRAFT_SOURCE=bundled`（取得しない）。どちらを返したかはレスポンスヘッダー `X-Minecraft-Source`。あわせて説明文を訂正: @K_WolFy_ は toka-kun さん本人の Scratch アカウント（ver.1.8.3 の「2人」は誤り）。ZZzzzzNN の Scratch（@ZZzzzzNN）を紹介文・クレジットに追記
- 2026/12/19 - **ver.1.8.5** ホーム下部の「更新確認用」の比較先を、Plus のリポジトリの `version.json` から、**Pro 自身のリポジトリ（main）の `version.json`** に変更（Plus が更新されても「更新あり」と出なくなる。**Pro を更新するたびに `version.json` の日付を上げること**）。`version.json` を `2026.12.19` に。`LICENSE` の MIT の著作権者と、README のライセンスの節に、Pro 部分の著作権者として **ZZzzzzNN** を追加
- 2026/12/20 - **ver.1.8.6** 点検で見つかった点の修正。①README に「ログインの設定（環境変数・必須）」を追加（`SESSION_SECRET` が必須であること、`LOGIN_PASSWORD`・`LOGIN_MAX_FAILS`・`LOGIN_FAIL_WINDOW_SEC`）。`render.yaml` で `SESSION_SECRET` を自動生成。環境変数が足りないときは、ログイン画面と起動ログではっきり知らせる ②依存パッケージを固定（`ytsr` を 3.8.4、`undici` を 8.14.1 に。`package-lock.json` を追加）。SoundCloud ライブラリが内蔵していた古い `axios 0.21.4`（既知の脆弱性）を、本体と同じ `axios 1.x` に差し替え（`overrides`）。`npm audit` の指摘は0件に ③ログインの回数制限（同じ回線から10分に30回まちがえると、残りの時間は受け付けない。成功すると0に戻る）。ログイン画面は、回数制限・設定未完了のときに専用のメッセージを出す ④マイクラの反映時間の説明を訂正（最大10分 → 最大15分）。gzip 圧縮を中身ごとに1回だけ作って使い回す（取得した版も同梱ファイルも）
- 2026/12/24 - **ver.1.9.5** クリスマスの見た目(雪・電飾・赤と緑のヘッダー)を追加。毎年12/1〜12/25に出て、最初はオン。ヘッダーの 🎄 で切り替え(ライト/ダークとは別の設定。オフはその年だけ覚える)
- 2026/12/24 - **ver.1.9.4** ログインしたあと、ブラウザごとに最初の1回だけアンケート(Microsoft Forms)を `/form` に表示する
- 2026/12/24 - **ver.1.9.3** 多言語の音声がある動画で、「音声を選択」（再生用・ダウンロード用）を言語ごとに分けて表示（オリジナル・吹き替え・自動吹き替えなども表示）
- 2026/12/24 - **ver.1.9.2** ①スリープタイマー（15/30/60分後、またはこの動画の終わりで停止） ②`,` / `.` キーで1コマ戻る・進む ③`/` キーで検索欄へ ④ホームの「続きから見る」から1件ずつ消せる
- 2026/12/23 - **ver.1.9.1** ①ライトモードで、ホーム左上のアクセスカウンター（外部サービスの画像）が暗く見える問題を修正。画像のURLの `darkmode=auto` は「端末がダークのとき `brightness(.6)` で暗くする」指定で、サイトの設定に関係なく端末の設定で暗くなっていた。サイトがライトのときだけ、暗くなった分を戻す（ダークのときは今までどおり。画像のURLは変えないので、数は増えない） ②映像と音声が別ファイルのとき（高画質）のずれを小さくした（新規 `public/js/wkt-avsync.js`）。映像を基準に、100ミリ秒ごとに音声を追いかけさせる（0.03秒以内は直さない・0.2秒までは速さを±8%まで変えて追いつかせる・それより大きければ位置を合わせ直す）。映像が読み込み待ちのときは音声も止め、再開時に位置を合わせる。音声の位置を動かすのにかかる時間を測って、その分だけ先へ動かす。合わせ直しが続くとき（30秒に3回）は「統合に切り替える」案内を出す（以前は 0.4 秒までのずれを放置していた）
- 2026/12/23 - **ver.1.9.0** 使いやすさの機能を追加。①画面の色を「ライト／ダーク／自動」で切り替えられる（右上のボタン。選んだ色はブラウザに覚える。初めてのときは今までのダーク。Tailwind で作った画面だけが対象で、ゲーム・チャット・他サイトを取り込んだ画面は変わらない。仕組みは `server/theme.js`（画面へ自動で入れる）・`public/js/wkt-theme.js`・`public/css/wkt-theme.css`（`tools/build_theme_css.py` で作る）） ②説明欄の時刻（`1:23` など）を押すと、その位置へ移動（Edu・nocookie も） ③「🔗 位置をコピー」でいまの位置のリンクを共有（`?t=`。Edu・nocookie も `?t=` から始まる） ④ホームに「続きから見る」 ⑤メディアキー・ロック画面からの操作とタイトル表示（Media Session）。共有リンクで開いたときの案内を「指定された位置」にした
- 2026/12/21 - **ver.1.8.8** 動画を読み込めない不具合を修正。YouTube から動画の情報（タイトル・チャンネル・関連動画）を取得できないと、動画のURLが取れていても、通常・Edu・nocookie の3つの再生方法がすべて「動画を取得できません」になっていた（Render など、YouTube に拒否されやすいサーバーで起きる）。情報が取れなくても再生できるようにし（タイトルとチャンネル名は oEmbed で補う。情報が欠けたページはキャッシュしない）、情報の取得に15秒の制限（`YT_INFO_TIMEOUT_MS` で変更可）を付けた。また、サーバーが動画を取得できない画面で、自動切替（次のサーバー → Edu再生）が止まっていたので、3秒後に自動で進むようにした。失敗の原因をログに出すようにした
- 2026/12/21 - **ver.1.8.7** 通信の暗号化（ver.1.7.2）の抜けを修正。①CSS・JavaScript などの静的ファイルと、未ログインのときの応答も、`http://` なら `https://` へ転送する（以前は平文のまま返していた） ②HTTPS の応答に `upgrade-insecure-requests` を付け、ページの中の `http://` も HTTPS にする ③画像ツールが、外部の画像サーバーに `http://` でつないでいたのを `https://` にした。埋め込み（iframe）は今までどおり使える

---

# 👥 クレジット

このプロジェクトは、多くの方々のコードによって成り立っています。

- [@wakame02](https://github.com/wakame02)
  - わかめtube 開発
  - Educationパラメーター
- [@toka-kun](https://github.com/toka-kun) 
  - わかめtube Plus 開発
  - Re: LABO5 開発
  - YouTube 埋め込み再生ツール 開発
  - Educationパラメーター
  - Scratch: @K_WolFy_
- ZZzzzzNN（[WakameTube-Pro](https://github.com/WakameTube-Pro)）
  - わかめtube Pro 開発（わかめtube Plus になかった機能の追加）
  - Scratch: @ZZzzzzNN
- [@siawaseok3](https://github.com/siawaseok3)
  - しあtube 開発
  - SiaTube API
  - トレンド情報
  - Educationパラメーター
- [@yuzubb](https://github.com/yuzubb)
  - YuZuTube API（廃止）
- [@Xerox-Pro](https://github.com/Xerox-Pro)
  - XeroxYT-NT 開発
  - XeroxYT-NT APIv1（廃止）
- [@mino-hobby-pro](https://github.com/mino-hobby-pro)
  - MIN-Tube-Pro 開発
  - LABO5 開発
  - MIN-Tube2 API
- [@yuto1106110](https://github.com/yuto1106110)
  - YouTube Plus+ 開発
- [@banana-coco](https://github.com/banana-coco) [@kuru-bana](https://github.com/kuru-bana)
  - Vercel & CodeSandbox デプロイ対応
- [@woolisbest-4520](https://github.com/woolisbest-4520) [@woolisbest-honke](https://github.com/woolisbest-honke) [@wl-unblock](https://github.com/wl-unblock)
  - Wista 開発
  - Wista Stream API（廃止）
  - Educationパラメーター
- [@senninsugar](https://github.com/senninsugar)
  - SenninTube Plus API（廃止）
  - KatuoTube API（廃止）
  - うおtube 開発
  - Proxy Wiki 開発
- [@c00lkimx01-creator](https://github.com/c00lkimx01-creator)
  - 仲良しtube Plus 開発
- [@dinguschan-owo](https://github.com/dinguschan-owo)
  - Helios 開発
- [@nautilus-os](https://github.com/nautilus-os)
  - GUST 開発
- [@YKI-539](https://github.com/YKI-539)
  - リアルタイム地震監視 RTEM
- [@Hikari_5544-1](https://gitlab.com/Hikari_5544-1) (GitLab)
  - ゲーム
- Claude (Anthropic)
  - ver.1.5.0 以降に追加された、ゲーム・ツールの多くを作成

---

# 📄 ライセンス

本プロジェクトは、元の作品のライセンスを尊重しつつ、独自の改善を加えた混在ライセンスとなっています。

- **元のプログラム部分（わかめtube）**
  - [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/deed.ja)
  - Copyright (c) wakame02
- **追加・改変されたプログラム部分（わかめtube Plus）**
  - [MIT License](https://opensource.org/licenses/MIT)
  - Copyright (c) 2026 toka-kun
- **追加・改変されたプログラム部分（わかめtube Pro）**
  - [MIT License](https://opensource.org/licenses/MIT)
  - Copyright (c) 2026 ZZzzzzNN

詳細はリポジトリ内の `LICENSE` ファイルをご確認ください。
