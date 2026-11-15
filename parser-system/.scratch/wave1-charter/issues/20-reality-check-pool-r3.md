# Reality-check the pool of R3

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

Roadmap entry **R3** (referent-relative quantities: "that card's mana value", "its power", "the exiled card's mana value",
"that much"; see `docs/ROADMAP.md`) has a pool of 352 single-gap cards in `results/04/pools.json`. The chief's own read of
eight random cards found several were "that much / that many" event amounts, a different mechanism from a referent's
characteristic, so the pool is probably inflated. The pool checks of tickets 11 to 15 showed that such pools are mostly
something else. Repeat the check for R3 and split it by mechanism.

Method: read `results/08/cut-log.md` and one finished check (`results/11/REPORT.md` and `results/11/work/`) and adapt them;
parsed output is `out/card-data.json`, gap clauses and handlers are in `out/coverage-data.json`, census clauses in
`/storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml`. Bucket every single-gap card of the
pool into: (a1) a referent's characteristic ("that card's mana value", "its power", "the exiled card's ..."), (a2) an event
or result amount ("that much", "that many", "twice that many", "that damage"), (a3) other referent quantities; (b) the
quantity is already bound in the parsed card (census row only); (c) another roadmap entry's gap (name it, for example Q1,
Q3, X-track); (d) other. For each (a) mechanism: the existing reader it would extend (the `Anaphoric` and `Demonstrative`
quantity scopes and their rebind in `phase-ast/src/types/ability.rs` and `parser/oracle_effect/mod.rs`), counted scope paths
by reading (no compiler), and whether it clears 15 single-gap cards as one unit. Seams by name, not line numbers. Write
`results/20/REPORT.md` (the standard report) and scripts in `results/20/work/`. No builds. Do not edit other entries' files
or tickets. List what you could not verify.

## Answer

At base 2e83200477, of 352 R3 single-gap cards (heuristic, no parser run): 51 real referent-characteristic gaps (a1: 18 pronoun/where-X bound to `Source`, 8 unparsed, 25 mixed), 7 event-amount gaps (a2), 0 other referent quantities (a3), 87 already bound in the parse (b), 166 other entries (P-track 45, C5 28, R4 21, R2 20, trigger shape 20, X-track 13, target phrase 12, rest 7), 41 other (34 a replacement amount-modifier family with no roadmap entry). Only unit: pronoun rebind, 18 cards, three antecedent kinds, about 6-8 paths by reading, clears 15 by count only. Report `results/20/REPORT.md`, scripts `results/20/work/`. Not verified: everything is heuristic, scope paths not compiled.
