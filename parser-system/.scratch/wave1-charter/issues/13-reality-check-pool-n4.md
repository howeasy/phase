# Reality-check the pool of N4

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

Wave-1 phase **N4** ("with" qualifiers: "with toxic" without a parameter, counters, names, shared qualities, stat
comparisons; see its entry in `docs/ROADMAP.md`) has a pool of 94 single-gap cards in `results/04/pools.json`. The cut of N1
showed that such a pool can be mostly something else: 61 of N1's 162 cards already carried the qualifier in their parse
(census rows only) and 59 more belonged to other entries' seams. Repeat that check for N4.

Method: read `results/08/cut-log.md` and the scripts in `results/08/work/` and adapt them; parsed output is
`out/card-data.json`, gap clauses and handlers are in `out/coverage-data.json`, census clauses in
`/storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml`. Bucket every single-gap card of the
pool into: (a) a real gap in reading a "with" qualifier (split by qualifier kind; each kind a candidate unit);
(b) the qualifier is already present in the parsed card (census row only); (c) another roadmap entry's gap (name it);
(d) other. Report counts per bucket; the units under the phase-fit rule with counted scope paths (by reading, no compiler);
whether the largest unit clears 15 single-gap cards; the seams verified by name; what a rerun needs. Write
`results/13/REPORT.md` (the standard report), scripts in `results/13/work/`. No builds. Do not edit other entries' files or
tickets. List what you could not verify.

## Answer
Resolved at base 2e83200477. Of 94 single-gap cards: (a) real "with" gap 45, (b) already in the parse 17, (c) other entries 27
(P-track 9, C4a 8, C5 6, N2 3, N1 1), (d) other 5. By kind the largest unit is "same name as that/chosen card" at 9; same-name
overall is 16 over two referents and two consumers (one needs an engine name-keyed restriction), about 9 counted paths, so it clears
15 only as a mixed cut. The roadmap seam `oracle_nom/filter.rs` already reads most qualifiers; failures are in consumers.
Files: `results/13/REPORT.md`, `results/13/work/` (scripts, `bucket.json`, `units.txt`). Not verified: causation (no parser run),
path counts (by reading), in-flight PRs.
