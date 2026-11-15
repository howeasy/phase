# Census row audit, 2026-11-14

`phase-ast/data/confirmed-misparses.toml` at `phase-rs/phase@2e83200477` has 2,998 rows, the verdicts of a model census; its
header says about 82.6% confirmation. On the 2026-11-14 baseline, 2,951 of the 6,204 single-gap cards are held unsupported only
by one of these rows (checked by the chief from `out/coverage-data.json`).

Two blind readers labelled the same 100 sampled rows (`random.Random(20261114)`, tickets 16 and 17) from Oracle text, the
cited clause and the rendered parse tree: reader A found 14% PARSE-RIGHT (95% interval 8.5% to 22.1%), reader B 6% (2.8% to
12.5%); including all UNSURE as right the upper bounds are 21% and 29%. They agreed on 75 of 100 labels and on four
PARSE-RIGHT rows: arm with aether, entangler, lost days, ral crackling wit. Extrapolated to the 2,951 row-only cards: about 180
to 410, not measured on that subset.

Pilot (ticket 23, 2026-11-14): runtime tests for those four cards, built on a fleet host in
`/storage/projects/parser-m0/wt/census-pilot` (one new test file, `crates/engine/tests/census_pilot.rs`, six tests, not
committed). The chief re-ran them: 6 passed. The engine behaves as the Oracle text says on the paths tested; so the four rows
look like false positives. The test file would be rejected upstream as a top-level test binary; it is evidence only.
