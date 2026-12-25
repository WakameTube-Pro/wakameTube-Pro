#!/bin/bash
# わかめtube NEXT - ワンコマンド起動スクリプト
# .env ファイルがあれば読み込み、なければ .env.example をコピーして使用

set -e

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

# .env ファイルがなければ .env.example をコピー
if [ ! -f .env ]; then
  if [ -f .env.example ]; then
    echo "📋 .env が見つからないため、.env.example をコピーして .env を作成します..."
    cp .env.example .env
    echo "✅ .env を作成しました。必要に応じて SESSION_SECRET などを編集してください。"
  else
    echo "⚠️  .env.example も見つかりません。環境変数を手動で設定してください。"
  fi
fi

# .env ファイルがあれば環境変数を読み込む
if [ -f .env ]; then
  echo "📦 .env から環境変数を読み込みます..."
  set -a
  source .env
  set +a
fi

# SESSION_SECRET が未設定なら自動生成
if [ -z "$SESSION_SECRET" ]; then
  echo "🔑 SESSION_SECRET が未設定のため、自動生成します..."
  export SESSION_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  echo "   生成された SESSION_SECRET: $SESSION_SECRET"
fi

# LOGIN_PASSWORD のデフォルト値（未設定なら wakame）
export LOGIN_PASSWORD="${LOGIN_PASSWORD:-wakame}"

# ポート番号のデフォルト値
export PORT="${PORT:-5000}"

echo "🚀 わかめtube NEXT を起動します (PORT=$PORT)..."
echo "📱 ブラウザで http://localhost:$PORT にアクセスしてください"
echo "🔑 ログインパスワード: $LOGIN_PASSWORD"
echo "   (Ctrl+C で停止)"
echo ""

exec node server.js
