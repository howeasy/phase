# Choose the six wave-1 phases

Type: grilling
Mode: HITL
Status: resolved
Blocked by: 04, 07
Label: wayfinder:grilling

## Question

Apply the selection rule to the pools: single-gap cards unlocked at fresh main (minimum 15), highest first, ties by
calmer seam files. Which six phases make wave 1, in what order, given a cap of two open PRs and the sequencing of
phases that touch `resolve_pronoun_target` or `parse_type_phrase_folding` after the user's open PRs? Where the rule's
result is close or surprising, the user decides.

## Answer

Resolved 2026-11-14 with the user, from `results/04/pools.md` at base 2e83200477 (pools are indicative; they are
re-measured at each phase's start).

Wave 1 is six phases, queued in this order and run as three file-disjoint pairs under the cap of two:

1. **N1** (exclusion qualifiers) with **C5** (verb argument frames: one verb per phase, chosen at the cut)
2. **R4** (player and owner projections of referents) with **Q3** ("where X is" bindings)
3. **N4** ("with" qualifiers) with **P3** (referent-state conditions)

Single-gap pool sizes at the baseline: N1 162, R4 145, C5 112, N4 94, Q3 87, P3 80 (raw total 680; pools overlap, so the
distinct total is lower). Hand precision at the worker's reading: N1 4/8 strict (the chief read about 6/8), R4 8/8,
C5 7/8, N4 8/8, Q3 8/8, P3 8/8.

Deviation from the selection rule, chosen by the user: the rule alone would give R3, R2, N1, R4, N2, C5 (raw 1,068). Left to
wave 2 or later, with reasons: R3 (pool mixes event amounts with referent characteristics and needs splitting), R2 (four
open engine PRs touch the same files; sequence after them), N2 (overlaps open PRs 10740 and 10477), N6c (waits on N1 to N5),
R1 (precision 1 of 8, cannot be separated by clause text), P1a (a whole condition family, not a unit). N1, R4 and N4 share
`oracle_nom/target.rs` or `filter.rs`, so they run one after another, never together: the pairs above are disjoint.

The first phase for the prototype cut is N1.
