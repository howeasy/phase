# Reality-check the pool of Q3

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

Wave-1 phase **Q3** ("where X is" bindings kept typed until the enclosing condition, event or choice is known; see its
entry in `docs/ROADMAP.md`) has a pool of 87 single-gap cards in `results/04/pools.json`, all "where X is" clauses. The cut
of N1 showed that such a pool can be mostly something else: 61 of N1's 162 cards already carried the qualifier in their parse
(census rows only) and 59 more belonged to other entries' seams. Repeat that check for Q3: a card containing "where X is"
may be failing on what X is bound to, not on the binding mechanism.

Method: read `results/08/cut-log.md` and the scripts in `results/08/work/` and adapt them; parsed output is
`out/card-data.json`, gap clauses and handlers are in `out/coverage-data.json`, census clauses in
`/storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml`. Bucket every single-gap card of the
pool into: (a) a real gap in binding or keeping the X reference (split by what X refers to; each a candidate unit);
(b) X is already bound correctly in the parsed card (census row only); (c) another roadmap entry's gap, for example the
quantity itself is unrecognised (name it); (d) other. Report counts per bucket; the units under the phase-fit rule with
counted scope paths (by reading, no compiler); whether the largest unit clears 15 single-gap cards; the seams verified by
name (the roadmap cites the where-X authority in `parser/oracle_effect/lower.rs`); what a rerun needs. Write
`results/14/REPORT.md` (the standard report), scripts in `results/14/work/`. No builds. Do not edit other entries' files or
tickets. List what you could not verify.

## Answer

Base 2e83200477, heuristic (no parser run). Of 87 cards: (b) bound already 8; (a-site) lost at verb site 4; (c) parser-diagnosed operand miss 28; 47 `where_x_binding` undecidable without a parser probe; (d) 3 random-number cards. No unit reaches 15 (largest family 17 is four shapes; coherent sub-units 8-9). Seams verified by name; scope ~6 paths by reading. Details: `results/14/REPORT.md`, scripts `results/14/work/`. Not verified: all buckets, the 8 (b) rows, the QuantityRef file.
