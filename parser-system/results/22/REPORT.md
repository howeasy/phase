# Report: ticket 22, reality check of the N6c pool (base 2e83200477, minto, no builds, no parser run)
Method: ticket 13's approach. `family.py` tags consumer family from the gap clause and dumps the parsed card from `out/card-data.json`;
`bucket.py` holds my hand verdict per card (read against the parsed output), checks coverage and totals. Verdicts are by reading, not by running the parser.
Rerun from project root: `python3 -I results/22/work/n6c_clauses.py results/22/work/n6c_single.json` (106 rows);
`python3 -I results/22/work/family.py out/card-data.json results/22/work/n6c_single.json results/22/work/family.json`;
`python3 -I results/22/work/bucket.py results/22/work/family.json results/22/work/bucket.json` (reproduced counts below).

## Buckets: 104 unique cards (106 rows; Urza, Planeswalker is listed 3 times by the pool tool)
- (a) real static affected-set or restriction-source gap: **44**. (b) already in the parse, census row only: **17**.
- (c) another entry: **11** = N2 "from among" cast permissions 8, N6a 1, Q1 1, X1a 1. (d) other: **32** = misc 12, Un-set/unknown quality 9,
  ability-borrowing statics ("has all activated abilities of ...") 7, this-turn cost-reduction effects 4.
The real N6c pool is 44, not 106.

## (a) by consumer (each a candidate unit) and by qualifier family needed
cost modification 11 (spell_filter is null in the parsed ModifyCost, so the filter is silently dropped); continuous modification 8;
targeting restriction 7 (parsed CantBeTargeted has no source filter at all); keyword grant 6; mana-spend restriction 5
(parsed ActivateOnly drops "of <type> sources"); other consumers 4; enters-as-a-copy replacement 3.
Needs N1 to N5: **16** (N3 9: "instant and sorcery spells" x4, "snow and Zombie", "~ and Samurai you control", "land or Bird", zone list, Merfolk/playtest;
N5 4 nearest fit; N4 2; N1 1). Needs none of N1 to N5: **21** (mana-spend 5, "from anywhere other than your hand" 4, invented subtypes/missing Creature 5,
others 7). Source qualifiers "from black sources" 7: N2 lists "from a colorless source" but P2 (filter-carrying source predicates) is as likely the home.

## Units and phase-fit
Largest single consumer is cost modification at 11; continuous plus keyword grant together are 14. **None clears 15**; the only cut over 15 mixes consumers.
Cost-modification unit, scope by reading (not compiled): `oracle_static/grammar.rs` (`parse_cost_modifier_target_filter`), `oracle_static/static_helpers.rs`
(`parse_cost_mod_*`), `oracle_static/cost_mod.rs`, `oracle_static/dispatch.rs`, `oracle_static/tests.rs`, `confirmed-misparses.toml`: about 6-7; 4 of the 11 need N1/N4/N5 pieces.
Landable before N1 to N5: mana-spend (5, in `oracle_effect/mana.rs`, outside N6c's roadmap scope `oracle_static/`), cast-origin cost mods (4), subtype fixes (5); each under 15.
Targeting restriction needs an engine change: `StaticMode::CantBeTargeted` is a unit variant (touches `statics.rs`, `targeting.rs`, `static_abilities.rs`, `layers.rs`, AI policies).
Seams by name only. N6c's scope `oracle_static/` misses mana restrictions and replacements.

## Not verified
No parser run: (b) = qualifier visible in the parsed card (Clement, Rona and the seven enters-with-counters cards may be wrong for another reason);
(a) causes read from parsed JSON; N-family assignments for N5/N2/P2 are nearest fits; scope paths by reading; in-flight PRs not checked.
(d) groups are coarse. First attempt of `family.py` hung on a backtracking regex (fixed).
Files: `results/22/work/` (`n6c_clauses.py`, `family.py`, `bucket.py`, outputs `.json`).
DONE
