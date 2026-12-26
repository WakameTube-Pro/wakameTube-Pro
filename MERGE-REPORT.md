# わかめtube Pro + NEXT 統合版 1.9.11

## 追加・統合
- AI Chat: NEXTの画面とAPIを追加。APIキーはハードコードせず、`AI_API_KEY`環境変数または画面で入力する方式。
- Utopia Proxy: NEXTのNode実装を追加。DNS/IP検査を含むSSRF対策付き。
- ニコニコ動画: 検索・ランキング・動画情報・HLS URL取得APIと画面を追加。
- Shorts: Proの既存プレイヤー/フィードを維持し、検索APIと検索欄を追加。
- API Hub: NEXTのカタログと全APIルートを `/api` にマウント。
- プレイヤー: Pro版を維持。NEXT版よりPro版に時刻リンク、Media Session等の機能が含まれるため、NEXT版で上書きしていない。

## セキュリティ・設定
- AIのソースに含まれていた固定APIキー文字列は削除。公開リポジトリにキーを置かないこと。OpenCode等を使う場合は `AI_API_KEY` をデプロイ環境に設定するか、AI Chat画面で自分のキーを入力する。
- API HubはProのログイン認証・CSRF相当の既存リクエスト制限の後ろに配置。
- Utopia Proxyは外部サイトを同一オリジン上で表示するため、ログイン済み利用を前提とする。信頼できないURLを不用意に開かないこと。

## 未実施
- 本番環境での外部API疎通・全画面の手動E2E確認は未実施。
- `npm install` と `npm test` はこの環境では実行していない。Node 24で依存関係をインストール後、デプロイ先で確認すること。
