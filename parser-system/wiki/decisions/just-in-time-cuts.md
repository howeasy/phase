# Perishable work is done just in time

On 2026-11-14 the user said not to delegate work that will quickly go out of date because of `main`. As of
`phase-rs/phase@2e83200477`, `main` had 216 commits in the previous 14 days; the seam files
`oracle_effect/mod.rs` and `phase-ast/src/types/ability.rs` had 29 and 27 of them (measured 2026-11-14 on the
upstream-main checkout `c66ede515f`, so the counts are a little older than the 216).

Decision, recorded in `docs/ROADMAP.md` (M0a and M0b) and `GLOSSARY.md`: durable work (card text, rules text, re-runnable
tools) can be done ahead; perishable work (pools, line numbers, file counts, unit cuts) is made for the one phase about to
start, on fresh `main`. Certification is per wave, never for the whole roadmap.

Consequence: a first plan to have workers census all ~40 entries' seams and scope counts was withdrawn before it was sent.
