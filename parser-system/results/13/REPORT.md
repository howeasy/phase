# Report: ticket 13, reality check of the N4 pool (base 2e83200477, minto, no builds)
Method: ticket 08's approach. `tools/pools.py` gives the 94 single-gap N4 cards and their gap clause; `work/bucket.py` tags the
qualifier kind from the clause and tests the parsed card in `out/card-data.json` for a marker and for Unimplemented nodes.
Commands (project root), rerun from scratch with the same counts: `python3 -I results/13/work/n4_clauses.py results/13/work/n4_single.json`;
`python3 -I results/13/work/bucket.py out/card-data.json results/13/work/n4_single.json results/13/work/bucket.json`;
`python3 -I results/13/work/units.py results/13/work/bucket.json > results/13/work/units.txt`.

## Buckets (94 cards)
- (a) real "with" qualifier gap: 45. (b) already in the parse, census row only: 17 (Plague Nurse, Wallop, Goreclaw, Locket...).
- (c) another entry: 27 = P-track conditions 9 (P3 is N4's wave-1 partner), C4a choose 8, C5 verb frames 6, N2 "from among them" 3, N1 "except for" 1.
- (d) other: 5 (count expressions x4; Hunting Wilds, where "with haste" is an animation grant).
The real N4 pool is 45, not 94.

## (a) by kind (first kind per card; lists in `work/units.txt`)
Same name: 16 = 9 "as that/the chosen card or spell" (Lobotomy, Reap Intellect, Kotose, Haunting Echoes, Harness the Storm,
Bloodbond March, Stroke of Luck, Hint of Insanity, Minamo's Meddling) + 7 "as a card exiled with ~" (Ashiok's Erasure, Ixalan's
Binding, Exclusion Ritual, Circu, Godsend, Circle of Confinement, Mindreaver). Then: power/toughness vs a referent 6, chosen
name/word/quality 6, mana value 5, plain power N 3, "with the same controller" 3, counters 3, total power 2, activated ability 1.

## Units and phase-fit
Largest single unit 9; same-name as one cut is 16, clearing 15 only by joining two referent shapes and consumers. No other kind exceeds 6.
Paths of the 16-card cut, by reading (not compiled): `oracle_target.rs` (`parse_same_name_suffix`, line 8847: only "~", "this X",
"that X"), `oracle_static/restriction.rs` (line 1451: "can't cast spells with the same name as" is a BLANKET CantBeCast, so those
6-7 cards need an engine-side name-keyed restriction), `oracle_trigger.rs`, `oracle_effect/search.rs`, `sequence.rs`, `imperative.rs`,
`phase-ast/.../ability.rs`, one engine casting file, `confirmed-misparses.toml`: about 9. T1 (>=2 units) yes, T2 (>=13 paths) no.

## Seams verified by name
- `oracle_nom/filter.rs` (`parse_with_property`, `parse_with_inner`, `parse_pt_comparison`) already reads power, toughness, mana value and
  counter qualifiers. Most (a) cards fail in consumers (attack triggers, cast restrictions, search/discard frames), so the roadmap's
  "extends filter.rs:116-135" is mostly mis-seamed. `FilterProp::SameName*`, `DifferentNameFrom`, `HasChosenName` exist.
- Collisions: P3 (partner), C4a lists N4 as a prerequisite, N1 shares files.

## Not verified
Causation (no parser run): (a) = no marker in the parsed card; (b) = marker anywhere in the card (10 hand-checked, one false positive,
Scrap Welder, overridden). The 5 verb-frame same-name cards are in (a) by judgement. Path counts by reading. In-flight PRs not checked.
A rerun needs `out/*` at a fresh base and the baseline worktree.
DONE
