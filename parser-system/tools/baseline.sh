#!/usr/bin/env bash
# Fresh card-data and coverage run on current upstream phase-rs/phase main, in a private directory on a fleet host.
# Touches no lane, no fleet checkout, pushes nothing. Usage: baseline.sh   (run on a minto host; use nohup)
set -euo pipefail
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR=/storage/targets/parser-m0
export CARGO_INCREMENTAL=0
W=/storage/projects/parser-m0
mkdir -p "$W"
cd "$W"
if [ ! -d phase ]; then
  git clone --reference /storage/projects/phase https://github.com/phase-rs/phase.git phase
fi
cd phase
git fetch -q origin main
git checkout -q --detach origin/main
git log -1 --format='%H %ci %s' > ../BASE_SHA.txt
echo "base: $(cat ../BASE_SHA.txt)"
mkdir -p data
if [ ! -d data/mtgjson ]; then
  cp -r /storage/projects/phase-lanes/lane-1/data/mtgjson data/mtgjson
fi
date -u +%Y-W%V > data/mtgjson/.refresh-week
export MTGJSON_SKIP_REFRESH=1
date -u +%FT%TZ > ../baseline.started
./scripts/gen-card-data.sh
mkdir -p ../out
cp client/public/coverage-data.json ../out/coverage-data.json
cp client/public/card-data-meta.json ../out/card-data-meta.json 2>/dev/null || true
cp client/public/parser-warning-patterns.json ../out/parser-warning-patterns.json 2>/dev/null || true
date -u +%FT%TZ > ../baseline.done
echo "DONE"
