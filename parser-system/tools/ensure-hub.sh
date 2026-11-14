#!/usr/bin/env bash
# Make sure THIS host has a read-only upstream reference for parser-system workers:
#   /storage/projects/parser-m0/phase        hub clone of phase-rs/phase (objects; nothing is built in it)
#   /storage/projects/parser-m0/wt/baseline  detached worktree at the project's baseline commit (out/BASE_SHA.txt)
# /storage/projects/parser-m0 is NOT synced between hosts, so every host that runs an upstream-reading worker needs this.
# Idempotent and quiet; run it before starting such a worker:  bash tools/ensure-hub.sh
set -eu
W=/storage/projects/parser-m0
mkdir -p "$W/wt"
cd "$W"
if [ ! -d phase ]; then
  if [ -d /storage/projects/phase ]; then
    git clone -q --reference /storage/projects/phase https://github.com/phase-rs/phase.git phase
  else
    git clone -q https://github.com/phase-rs/phase.git phase
  fi
fi
base=$(cut -d' ' -f1 /storage/projects/phase-handoff/parser-system/out/BASE_SHA.txt)
git -C phase cat-file -e "$base^{commit}" 2>/dev/null || git -C phase fetch -q origin main
if [ -d wt/baseline ]; then
  git -C wt/baseline checkout -q --detach "$base"
else
  git -C phase worktree add -q --detach "$W/wt/baseline" "$base"
fi
echo "$(hostname): hub ok, wt/baseline at $(git -C wt/baseline rev-parse --short HEAD)"
