# Node.js 24系の軽量版を使用
FROM node:24-slim

WORKDIR /app

# package.json をコピー
COPY package*.json ./

# KoyebのBuildpackエラーを回避するため、ここで強制インストール
RUN npm install --legacy-peer-deps

# ソースコードをコピー
COPY . .

# Hugging Face Spaces の特殊ユーザーからアプリを読めるようにする(書き込みは /tmp のみ)
RUN chmod -R a+rX /app && chmod 777 /tmp

# 【重要】Hugging Face Spaces必須のポート番号「7860」に統一
# Koyebもこの設定を読み取って7860ポートで動いてくれます
ENV PORT=7860
# 本番モード (エラー画面にスタックトレースを出さない・テンプレートをキャッシュする)
# ※ npm install の「後」に設定している (先に設定すると devDependencies が入らなくなるため)
ENV NODE_ENV=production
EXPOSE 7860

# サーバー起動コマンド
CMD ["node", "server.js"]
