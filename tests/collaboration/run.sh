#!/usr/bin/env bash
# Requires the adjacent rag-server checkout, PostgreSQL, Chromium and Python Playwright.
set -euo pipefail
cd "$(dirname "$0")"
export QA_DIST="${QA_DIST:-$(pwd)/../../dist}"
test -f "$QA_DIST/index.html"
export QA_DB="qa_$(openssl rand -hex 8)"
export QA_TLS=$(mktemp -d)
db() {
  node -e 'const {Client}=require("../../../rag-server/node_modules/pg");
    const c=new Client({host:"127.0.0.1",database:"postgres"});
    c.connect().then(()=>c.query(process.argv[1])).finally(()=>c.end())' "$1 DATABASE $QA_DB"
}
cleanup() {
  if [[ -n ${pid:-} ]]; then kill "$pid" || true; wait "$pid" || true; fi
  rm -f "$QA_TLS/key.pem" "$QA_TLS/cert.pem" "$QA_TLS/log"
  rmdir "$QA_TLS"
  if [[ -n ${created:-} ]]; then db DROP; fi
}
trap cleanup EXIT
db CREATE
created=yes
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -keyout "$QA_TLS/key.pem" -out "$QA_TLS/cert.pem" 2>/dev/null
node fixture.cjs > "$QA_TLS/log" &
pid=$!
for i in {1..100}; do
  if grep -q '^https://localhost:4396' "$QA_TLS/log"; then
    python -B cards.py
    python -B navigation.py
    python -B sharing.py
    python -B recovery.py
    exit 0
  fi
  kill -0 "$pid"
  sleep .2
done
exit 1
