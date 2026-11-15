# Report: ticket 21, reality check of the N2 pool (base 2e83200477, minto, no builds, no parser run)
Method: ticket 13's, adapted. `tools/pools.py` selector N2 gives the 118 single-gap cards and their gap clause; `work/bucket.py` tags the
qualifier kind from the clause and tests the parsed card in `out/card-data.json` for a marker and for Unimplemented nodes.
Commands (project root): `python3 -I results/21/work/n2_clauses.py results/21/work/n2_single.json`;
`python3 -I results/21/work/bucket.py out/card-data.json results/21/work/n2_single.json results/21/work/bucket.json`; units in `work/units.txt`,
clause list in `work/clauses.txt`. Rerun gives the same counts (118; a 25, b 35, c 28, d 30).

## Buckets (118 cards)
- (a) real zone/source qualifier gap: 25. (b) qualifier already in the parse, census row only: 35 (mostly plain "from among them" with a Dig or
  TrackedSet node, "from your graveyard" with InZone; e.g. Cache Grab, Recall, Invasion of Tolvada, Hedonist's Trove).
- (c) another entry: 28 = C4a "choose ... from among them" frame 16, P-track condition envelope 9 (Uldaros Theorix, Laboratory Drudge...), C5 verb frame 3.
- (d) other: 30 = 16 per-type pick count ("a creature card and/or a land card from among them": parsed Dig has keep_count 1, so the gap is the
  count of picks, not the zone; Benefaction of Rhonas, Kiora, Sludge Titan, Relentless Pursuit, Ojer Kaslem, Eivor...), 11 with another qualifier
  (mana value X, "with", total, shares: N4 family), 3 counter-removal / random-choice frames.
The real N2 pool is 25, not 118. "From among" is the bulk of the pool but is rarely a zone-qualifier gap.

## (a) by kind (each a candidate unit)
- "put there / milled this turn" on a graveyard target: 6 (Abyssal Harvester, Tato Farmer, The Master Transcendent, Reenact the Crime,
  Captain N'ghathrod, Ghost of Ramirez DePietro). `FilterProp::ZoneChangedThisTurn` already exists; the parse has InZone Graveyard and no history.
- "from among cards exiled with X / in exile with counters / outside the game": 6 (Rona, Bag of Devouring, Boiling Rock Rioter, Tasha, Spawnsire, Dragon-Kami's Egg).
- "from among them/those cards" with no marker: 5 (Mindclaw Shaman, Shadow of the Enemy, Meeting of the Five, Lluwen, Spirit of Resilience), mixed verbs.
- "from a colorless/creature/noncreature source" (ability copy/counter): 3 (Abstruse Archaic, Echo, Dissonant Wave).
- possessed zone: 5 (Cantor of the Refrain, Chandra's Phoenix, Necrotic Plague, Soul of Shandalar, Kami of Mourning). Clauses are "this card from
  your/its owner's graveyard" inside triggers/costs, a self-zone shape, not a target filter; only 2 (Cantor, Necrotic Plague) are R4's OtherPoss. Weakest bucket.
- Multi-zone list ("graveyard or exiled card", Sorceress's Schemes; Aurelia's Vindicator; Endless Detour): all three have the marker, so none are (a).
Largest unit 6; all of (a) is 25 only by joining five kinds with different consumers. The 15 floor is not met by any single unit.

## Units and phase-fit (paths by reading, not compiled)
Seams: `oracle_target.rs` (`parse_zone_suffix_nom`, `ZoneQual`; in-flight 10740/10477 per ticket 07, not re-derived), `oracle_nom/filter.rs`,
`oracle_nom/target.rs`, `phase-ast/.../ability.rs` (`FilterProp::ZoneChangedThisTurn` exists; exiled-with and source-qualifier predicates may need
new variants, not checked), `confirmed-misparses.toml`, and consumers (`oracle_effect` cast-from-zone, ability copy/counter). Roughly 6-9 paths for the
all-kinds cut. The history unit (6) is smallest and touches the two functions the open PRs edit: per ticket 07, re-measure after they merge.

## Not verified
Causation (no parser run): (b) = marker anywhere in the parsed card, so a card may still have a different gap (only a few hand-read: Benefaction,
Abyssal Harvester, Abstruse Archaic, Recall, Invasion of Tolvada, Cache Grab); "plain" (b) from-among cards (e.g. Tracker's Instincts) may fail
elsewhere. (d) per-type pick count rests on Dig keep_count 1 in 8 parsed cards, not on a run. Marker names for exiled-with and source
qualifier are guesses (no marker found = counted real). Path counts by reading. Whether 10740/10477 already fix any (a) card: not checked
beyond ticket 07. A rerun needs `out/*` at a fresh base and the baseline worktree.
DONE
