#!/bin/bash
# Publishes one built page to https://jet.daniel-boll.me/preview/ . The game at / is not touched. Usage: server/preview.sh <index.html>
set -euo pipefail
file=${1:?page to publish}; url=https://jet.daniel-boll.me/preview/; want=$(md5 -q "$file")
ssh dboll 'mkdir -p ~/through-the-jet/site/preview; chmod 755 ~/through-the-jet/site/preview'
scp -q "$file" dboll:through-the-jet/site/preview/.index.new
ssh dboll 'cd ~/through-the-jet/site/preview; chmod 644 .index.new; mv .index.new index.html'
for _ in $(seq 10); do
  [ "$(curl -fsS -m 10 "$url" 2>/dev/null | md5 -q || true)" = "$want" ] && { echo "live: $url $want"; exit 0; }
  sleep 2
done
echo "Uploaded, but $url does not serve it yet" >&2; exit 1
