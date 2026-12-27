#!/bin/bash
# Publishes the COMMITTED dist/index.html to https://jet.daniel-boll.me. Usage: server/deploy.sh [commit or tag]
# A new page only replaces one file. Dokploy is involved when server/compose.yml changed, or the first time.
set -euo pipefail
cd "$(dirname "$0")/.."
ref=${1:-HEAD}; url=https://jet.daniel-boll.me/; tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
git show "$ref:dist/index.html" > "$tmp/index.html"
want=$(md5 -q "$tmp/index.html")
ssh dboll 'mkdir -p ~/through-the-jet/site'
scp -q "$tmp/index.html" dboll:through-the-jet/site/.index.new
ssh dboll 'chmod 644 ~/through-the-jet/site/.index.new; mv ~/through-the-jet/site/.index.new ~/through-the-jet/site/index.html'
if ! ssh dboll 'cat ~/through-the-jet/compose.yml 2>/dev/null' | cmp -s - server/compose.yml; then
  scp -q server/compose.yml dboll:through-the-jet/.compose.new
  ssh dboll 'mv ~/through-the-jet/.compose.new ~/through-the-jet/compose.yml'
  ssh dboll 'python3 -' < server/deploy.py || { ssh dboll 'rm -f ~/through-the-jet/compose.yml'; exit 1; }
fi
for _ in $(seq 20); do
  got=$(curl -fsS -m 10 "$url" 2>/dev/null | md5 -q || true)
  [ "$got" = "$want" ] && { echo "live: $url  $(git rev-parse --short "$ref^{commit}")  $want"; exit 0; }
  sleep 2
done
echo "Published, but $url does not serve this version yet" >&2; exit 1
