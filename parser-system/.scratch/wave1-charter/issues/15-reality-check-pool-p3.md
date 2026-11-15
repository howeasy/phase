# Reality-check the pool of P3

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

Wave-1 phase **P3** (referent-state conditions: "if it's a creature card", "if that card has the chosen name", "if a card
... was ... this way"; see its entry in `docs/ROADMAP.md`) has a pool of 80 single-gap cards in `results/04/pools.json`. The
cut of N1 showed that such a pool can be mostly something else: 61 of N1's 162 cards already carried the qualifier in their
parse (census rows only) and 59 more belonged to other entries' seams. Repeat that check for P3.

Method: read `results/08/cut-log.md` and the scripts in `results/08/work/` and adapt them; parsed output is
`out/card-data.json`, gap clauses and handlers are in `out/coverage-data.json`, census clauses in
`/storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml`. Bucket every single-gap card of the
pool into: (a) a real gap in reading a condition about a referent (split by predicate kind; each kind a candidate unit);
(b) the condition is already present in the parsed card (census row only); (c) another roadmap entry's gap, for example the
referent itself is bound wrongly (R-track) or the condition belongs to P1a or P5 (name it); (d) other. Report counts per
bucket; the units under the phase-fit rule with counted scope paths (by reading, no compiler); whether the largest unit
clears 15 single-gap cards; the seams verified by name; what a rerun needs. Note that P3 depends on R2 and R6 in the roadmap:
say whether the real pool can land without them. Write `results/15/REPORT.md` (the standard report), scripts in
`results/15/work/`. No builds. Do not edit other entries' files or tickets. List what you could not verify.

## Answer

Done at base 2e83200477, no builds. Of the 80 single-gap cards: 46 real referent-condition gaps (type 13, status 14, mana value 8,
chosen name 6, P/T and counters 4, colour 1), 7 already carry the condition in the parse, 14 belong to other entries (X1a 5, P5 5, P1a 4),
13 other. No unit by predicate kind clears 15; a combined unit on `TargetMatchesFilter` would be at most 28. 33 of the 46 do not
need R2/R6. Seams, scope paths (4 to 6, by reading) and what is not verified: `results/15/REPORT.md`; scripts and data in `results/15/work/`.
