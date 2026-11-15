# Pool reality checks, 2026-11-14

At baseline `phase-rs/phase@2e83200477`, workers re-bucketed the single-gap pool of each roadmap entry into real gaps for the
seam, cards whose parse already carries the element (held only by a census row), other entries' gaps, and other. Heuristic:
no parser was run; each report lists what it could not verify. Sources: tickets 08 (the N1 cut), 11 to 15, 19 to 22 and their
`results/<NN>/REPORT.md`.

| Entry | Pool | Real gaps for the seam | Largest single unit |
|---|---|---|---|
| N1 | 162 | at most 27 over four consumers | 12 |
| R4 | 145 | 56 | 28 (projected player as effect subject, mixed verbs); 15 (possessed-zone owner binding) |
| C5 | 112 | by verb: create 0, spend 20, put 18, reveal 11, draw 2 | spend 20, seam `mana.rs`, about 14 wordings |
| N4 | 94 | 45 | 9; same-name 16 if two referent shapes are joined |
| Q3 | 87 | 4 binding-lost | none; 47 undetermined without a parser run |
| P3 | 80 | 46 | 14 per kind; 28 as one machinery unit (33 land without R2/R6) |
| R2 | 179 | about 9 | 3 |
| R3 | 352 | 58 | 18 (pronoun/where-X referent rebind, uncertain) |
| N2 | 118 | 25 | 6 |
| N6c | 106 | 44 | 11 (cost modification) |

The R3 check found a replacement amount-modifier family (34 cards, "that many plus one", "twice that many") with no roadmap
entry. The roadmap's seam citations were partly wrong: "other than" lives in `oracle_target.rs`, not `oracle_nom/filter.rs`.
Cards held only by a census row whose parse looks right (bucket b): N1 61, R4 43, N2 35, R2 39 (21 are search-then-put tutors
parsing like 794 supported cards), N4 17, N6c 17, Q3 8, P3 7; overlaps between entries were not removed.

Consequence recorded 2026-11-14: parser units yield tens of cards each, not hundreds; the user chose to measure a census release
by parse signature before re-choosing wave 1.
