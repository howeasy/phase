#!/usr/bin/env bash
# Fresh card-data and coverage run on current upstream phase-rs/phase main, in its OWN git worktree on a fleet host.
# Layout (all under /storage/projects/parser-m0, never a fleet lane or fleet checkout):
#   phase/        hub clone of phase-rs/phase (objects only; nothing is built in its working tree)
#   wt/baseline/  detached worktree at origin/main: where card data is generated
#   out/          the outputs worth keeping
# Product phases get their own worktrees next to it: wt/<phase>. Pushes nothing. Usage: nohup baseline.sh > baseline.log &
set -euo pipefail
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR=/storage/targets/parser-m0
export CARGO_INCREMENTAL=0
W=/storage/projects/parser-m0
mkdir -p "$W/wt" "$W/out"
cd "$W"
if [ ! -d phase ]; then
  git clone --reference /storage/projects/phase https://github.com/phase-rs/phase.git phase
fi
git -C phase fetch -q origin main
if [ -d wt/baseline ]; then
  git -C wt/baseline checkout -q --detach origin/main
else
  git -C phase worktree add -q --detach "$W/wt/baseline" origin/main
fi
cd wt/baseline
git log -1 --format='%H %ci %s' > "$W/out/BASE_SHA.txt"
echo "base: $(cat "$W/out/BASE_SHA.txt")"
mkdir -p data
if [ ! -d data/mtgjson ]; then
  cp -r /storage/projects/phase-lanes/lane-1/data/mtgjson data/mtgjson
fi
export MTGJSON_SKIP_REFRESH=1
date -u +%FT%TZ > "$W/out/baseline.started"
./scripts/gen-card-data.sh
cp client/public/coverage-data.json "$W/out/coverage-data.json"
cp client/public/card-data-meta.json "$W/out/" 2>/dev/null || true
cp client/public/parser-warning-patterns.json "$W/out/" 2>/dev/null || true
date -u +%FT%TZ > "$W/out/baseline.done"
echo DONE
