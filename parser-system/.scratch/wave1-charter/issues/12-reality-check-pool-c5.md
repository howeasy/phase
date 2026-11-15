# Reality-check the pool of C5

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

Wave-1 phase **C5** (verb argument frames, one verb per phase; see its entry in `docs/ROADMAP.md`) has a pool of 112
single-gap cards in `results/04/pools.json`, mixing five verbs (create, reveal, put, spend, draw). The cut of N1 showed that
such a pool can be mostly something else: 61 of N1's 162 cards already carried the exclusion in their parse (census rows
only) and 59 more belonged to other entries' seams. Repeat that check for C5, and split by verb.

Method: read `results/08/cut-log.md` and the scripts in `results/08/work/` and adapt them; parsed output is
`out/card-data.json`, gap clauses and handlers are in `out/coverage-data.json`, census clauses in
`/storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml`. Bucket every single-gap card of the
pool, per verb, into: (a) a real verb-frame gap (split by argument shape; each shape a candidate unit); (b) the frame is
already present in the parsed card (census row only); (c) another roadmap entry's gap (name it); (d) other. Report counts
per verb and bucket; which single verb has the largest real pool and whether it clears 15 single-gap cards as one unit;
the phase-fit units with counted scope paths (by reading, no compiler); the seams verified by name; what a rerun needs.
Write `results/12/REPORT.md` (the standard report), scripts in `results/12/work/`. No builds. Do not edit other entries'
files or tickets. List what you could not verify.

## Answer
At base 2e83200477 the 112 C5 single-gap cards split create 38, spend 20, put 19, draw 19, reveal 16; none is (b) already parsed.
Real verb-frame shapes: put 18 (5 shapes, largest 5), reveal 11, draw 2, create 0 (19 are named tokens missing from
`known-tokens.toml`, a data gap). Largest real pool is spend, 20, but it is a mana-spend-rider family with its seam in
`oracle_effect/mana.rs`/`ManaSpendRestriction`, about 14 wordings (over the ten-shape cap), about 9 scope paths. So "one verb
per phase" clears 15 for no verb as a verb frame. Details and unverified items: `results/12/REPORT.md`; scripts `results/12/work/`.
