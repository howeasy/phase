# Reality-check the pool of N6c

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

Roadmap entry **N6c** (static affected sets and restriction sources use the shared qualifier reader: "Samurai you control",
"of spells", "can't be the target of spells"; see `docs/ROADMAP.md`) has a pool of 106 single-gap cards in
`results/04/pools.json`. It was left out of wave 1 because it waits on N1 to N5. The pool checks of tickets 11 to 15 showed
that such pools are mostly something else. Repeat the check for N6c, and say how much of the real pool needs N1 to N5 and how
much does not.

Method: read `results/08/cut-log.md` and one finished check (`results/13/REPORT.md` and `results/13/work/`) and adapt them;
parsed output is `out/card-data.json`, gap clauses and handlers are in `out/coverage-data.json`, census clauses in
`/storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml`. Bucket every single-gap card of the
pool into: (a) a real gap in a static's affected set or a restriction's source (split by consumer: continuous modification,
casting or targeting restriction, keyword grant, others; each consumer a candidate unit; mark which qualifier family from
N1 to N5 each needs, if any); (b) already present in the parsed card (census row only); (c) another roadmap entry's gap
(name it); (d) other. For the units: counted scope paths by reading (no compiler), whether the largest unit clears 15
single-gap cards, and whether it can land before N1 to N5. Seams by name, not line numbers. Write `results/22/REPORT.md`
(the standard report) and scripts in `results/22/work/`. No builds. Do not edit other entries' files or tickets. List what you
could not verify.

## Answer

Done at base 2e83200477, by reading parsed output (no parser run, no build). Full numbers in `results/22/REPORT.md`; scripts and outputs in `results/22/work/`.
Of 104 unique pool cards (106 rows; Urza, Planeswalker repeats): (a) real gap 44, (b) already parsed 17, (c) other entries 11 (N2 8, N6a, Q1, X1a), (d) other 32.
(a) by consumer: cost modification 11, continuous 8, targeting restriction 7, keyword grant 6, mana-spend 5, other 4, enters-as-copy 3.
16 of the 44 need an N1 to N5 family (N3 9, N5 4, N4 2, N1 1); 21 need none; 7 are source qualifiers (N2 or P2). No unit reaches 15 (largest 11; continuous plus keyword grant 14); the 15+ reading is a mixed cut.
Not verified: no parser run, (b) and the N-family fits are judgement, scope paths by reading, in-flight PRs not checked.
