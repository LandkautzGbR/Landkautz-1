#!/bin/sh
# alle Tests auf vier Prozesse verteilt
cd "$(dirname "$0")" && d=$(mktemp -d) && r=0
for i in 1 2 3 4; do (node geometry.test.js $i/4 > "$d/$i" 2>&1; echo $? > "$d/$i.rc") & done; wait
for i in 1 2 3 4; do cat "$d/$i"; [ "$(cat "$d/$i.rc")" = 0 ] || r=1; done; exit $r
