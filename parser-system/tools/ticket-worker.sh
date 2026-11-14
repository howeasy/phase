#!/usr/bin/env bash
# Start one fresh headless worker (tmux, Claude) on one wayfinder ticket. Run on a minto host.
# Usage: ticket-worker.sh <ticket-number> [model] [effort]      e.g.  ticket-worker.sh 02
# The worker's stream goes to /storage/projects/phase-handoff/wrangle/logs/ps-<NN>.jsonl (synced), and
# `ps-<NN>.done` appears when it exits. Read results/<NN>/REPORT.md; do not tail the jsonl into a conversation.
set -eu
P=/storage/projects/phase-handoff/parser-system
n="$1"; model="${2:-sonnet}"; effort="${3:-medium}"
ticket=$(ls "$P"/.scratch/wave1-charter/issues/"$n"-*.md 2>/dev/null | head -1)
[ -n "$ticket" ] || { echo "no ticket $n"; exit 1; }
mkdir -p "$P/briefs/prompts" "$P/results/$n"
prompt="$P/briefs/prompts/ticket-$n.md"
cat > "$prompt" <<EOF
Work through the wayfinder map at $P/.scratch/wave1-charter/map.md: resolve ticket $ticket.
Follow $P/briefs/WORKER-COMMON.md exactly (read it first, then CLAUDE.md, GLOSSARY.md, the map and the ticket).
Write your report to $P/results/$n/REPORT.md.
EOF
exec /storage/projects/phase-handoff/wrangle/prompts/launch.sh "ps-$n" "$P" "$prompt" "$model" "$effort"
