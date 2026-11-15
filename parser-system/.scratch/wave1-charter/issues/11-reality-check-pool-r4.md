# Reality-check the pool of R4

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

Wave-1 phase **R4** (player and owner projections of referents: "that player's graveyard", "defending player's
graveyard", "under their owner's control"; see its entry in `docs/ROADMAP.md`) has a pool of 145 single-gap cards in
`results/04/pools.json`. The cut of N1 showed that a pool of this kind can be mostly something else: 61 of N1's 162 cards
already carried the exclusion in their parse (census rows only) and 59 more belonged to other entries' seams. Repeat that
check for R4.

Method: read `results/08/cut-log.md` and the scripts in `results/08/work/` (`n1_clauses.py`, `classify.py`, `bucket.py`)
and adapt them; parsed output is `out/card-data.json`, gap clauses and handlers are in `out/coverage-data.json`, census
clauses in `/storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml`. Bucket every single-gap
card of the pool into: (a) a real gap for this entry's seam (split by consumer, each consumer a candidate unit);
(b) the projection is already present in the parsed card (census row only); (c) another roadmap entry's gap (name it);
(d) other. Report counts per bucket; the units under the phase-fit rule with counted scope paths (by reading, no
compiler); whether the largest unit clears 15 single-gap cards; the seams verified by name (function names, not line
numbers); and what a rerun on a later baseline needs. Write `results/11/REPORT.md` (the standard report) and put scripts
in `results/11/work/`. No builds. Do not edit other entries' files or tickets. Heuristic bucketing is judgement: list what
you could not verify.

## Answer

Resolved at base 2e83200477 (heuristic, no parser run). Of the pool's 145 single-gap cards: 56 real R4 gaps (a), 43 projection present or owner-default (b), 44 another entry's seam (c), 2 other (d). (a) splits into possessed-zone owner binding (15, seam `ZoneQual::OtherPoss` in `parse_zone_suffix_nom`) and projected player as effect subject (28 with shuffle/pay, `subject_player_antecedent`; mixed verbs) plus damage/controller/discard remainders. Largest unit clears 15 only on count (28 mixed, or 15 exactly with zero margin). Scope paths about 5 to 7 by reading, not measured. Details, seams and what is not verified: `results/11/REPORT.md`; scripts `results/11/work/`.
