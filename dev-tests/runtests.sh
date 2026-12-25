#!/bin/bash
# tests/*.js をまとめて実行する(補助用は除く)。
# 使い方: bash runtests.sh            … 全部
#         bash runtests.sh 2/4        … 4つに分けた、2つ目だけ (1回の実行に時間の制限がある環境用)
cd "$(dirname "$0")/tests"
export NODE_PATH="$(npm root -g):$(pwd)/../run/node_modules"
export FIRST_FORM=off   # 最初の1回のアンケートは first-form.js で確認する。ほかのテストでは出さない
part=${1:-1/1}; k=${part%/*}; N=${part#*/}
pass=0; fail=(); i=0
for f in *.js; do
  case "$f" in _*.js|chat-e2e-server.js|fake-upstash.js|space-repro-old.js|ejscheck.js) continue;; esac
  i=$((i+1)); [ $(( (i-1) % N + 1 )) -eq "$k" ] || continue
  a=""; case "$f" in check.js|handlers.js) a=../run;; esac
  if timeout 200 node "$f" $a > "/tmp/t_${f%.js}.log" 2>&1; then pass=$((pass+1)); else fail+=("$f"); fi
done
echo "part $part: pass=$pass fail=${#fail[@]} ${fail[*]}"
