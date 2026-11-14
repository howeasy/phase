# Fresh coverage baseline at current main

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

Produce a coverage run (card data and coverage report) on current `phase-rs/phase` main in its own worktree on a fleet
host, and record the base commit. Every pool and ranking in this map is computed against it.

Progress note: started on minto-1 in `/storage/projects/parser-m0/wt/baseline` (script `tools/baseline.sh`); outputs
land in `/storage/projects/parser-m0/out/`.

## Answer

Done 2026-11-14 (started 17:43Z, finished 18:00Z, about 17 minutes) on minto-1, in the detached worktree
`/storage/projects/parser-m0/wt/baseline`. Base commit `2e83200477` (upstream main, 2026-11-14 20:31 +0000). Outputs in
`/storage/projects/parser-m0/out/`: `coverage-data.json` (67.5 MB), `card-data-meta.json`,
`parser-warning-patterns.json`, `BASE_SHA.txt`.

Headline (read by me from `coverage-data.json`): 36,287 cards, 29,350 supported, 6,937 unsupported, 6,204 of them
with exactly one gap. The unsupported total is the same as the 2026-11-10 run (6,937); which cards they are was not
compared. It ages as `main` moves: pools must be re-run at each phase's start.
