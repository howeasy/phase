# Reality-check the pool of R2

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

Roadmap entry **R2** (the object a selecting or moving instruction picked is the referent of a later "it / that card /
that creature", with its new incarnation after a zone change; see `docs/ROADMAP.md`) has a pool of 179 single-gap cards in
`results/04/pools.json`. It was left out of wave 1 because four open engine PRs touch the same files. The pool checks of
tickets 11 to 15 showed that such pools are mostly something else (for N1, 61 of 162 cards already parsed and 59 belonged to
other entries). Repeat the check for R2, including its engine side.

Method: read `results/08/cut-log.md` and one finished check (`results/11/REPORT.md` and `results/11/work/`) and adapt them;
parsed output is `out/card-data.json`, gap clauses and handlers are in `out/coverage-data.json`, census clauses in
`/storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml`. Bucket every single-gap card of the
pool into: (a) a real referent-binding gap (split by producer: Dig, search, change-zone, return, others; each producer a
candidate unit); (b) the referent is already bound correctly in the parsed card (census row only); (c) another roadmap
entry's gap (name it); (d) other. For the units: the counted scope paths by reading (no compiler), including the engine
publication side (`game/zone_pipeline.rs`, `game/effects/mod.rs`), whether the largest unit clears 15 single-gap cards, and
which of the open PRs in ticket 07's answer (10636, 10637, 10574, 10540) it would have to follow. Seams by name, not line
numbers. Write `results/19/REPORT.md` (the standard report) and scripts in `results/19/work/`. No builds. Do not edit other
entries' files or tickets. List what you could not verify.

## Answer

Done at base 2e83200477 (heuristic, no parser run, no build). Of 179 single-gap cards: about 9 real referent-binding gaps
(largest producer unit 3: manifest dread 2, triggering-card return 3, delayed-trigger referents 2, reveal-until 2), 39 census
rows already bound (21 search-then-put cards use the engine's `Any` forward target, identical to supported tutors; 18 marker-bound),
85 other entries (X1a/X1b 39, R3 16, R1 16, P3/N4 7, A1/A2 7), 43 other (cast permissions 24, unclassified 19). No unit clears 15; engine scope by reading about 9 to
10 paths, and engine work would follow 10636, 10637, 10574, 10540. Files: `results/19/REPORT.md`, `results/19/work/`.
Not verified: see the report.
