# Ticket 25: replacement amount-modifier family (base 2e83200477; reading only, no parser run, no build)
Did: wrote `tools/amount_modifier_pool.py` (selector: a sentence of an UNSUPPORTED card that is a "would ... instead" replacement
and carries amount arithmetic). Ran: `python3 -I tools/amount_modifier_pool.py out/coverage-data.json
/storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml results/25/work/pool.json` -> **80 cards, 70
single-gap** (ticket 20 said 34; its regex was narrower). Then `python3 -I results/25/work/bucket.py results/25/work/pool.json
results/25/work/bucket.json` (labels are hand-written in the script from reading each card's replacement in `out/card-data.json`).
## Is it a class? Yes, but it is a qualifier-and-event problem, not an arithmetic problem
The arithmetic is already carried: `QuantityModification` {Times, Half, Plus, Minus, Prevent} and `DamageModification` {Double, Triple,
Plus, Minus, SetTo...} in `phase-ast/src/types/ability.rs`, applied in `engine/src/game/replacement.rs` (`scale_event_quantity`,
`gain_life_applier`, damage applier with `damage_source_filter`/`damage_target_filter`). Parsed in `oracle_replacement.rs`
(`parse_damage_modification_replacement`, `parse_damage_modification_phrase`, the AddCounter/CreateToken quantity paths). 144 supported
cards already use it (damage 71, counters 29, tokens 12, life 8+1, event-amount forms for dice, scry, draw, mill; coverage-data parse_details).
## Buckets, 70 single-gap cards (one each; table in `work/bucket.json`)
- (a) real gap 42: times 15, plus/minus 14, replace-with 10, additional 2 (trigger doubling), half 1. Failure modes: arithmetic parsed but a source/target/scope qualifier dropped or widened 13 (Overblaze, Obosh, Bitter Feud, Curse of Bloodletting, Goldnight Castigator, Inquisitor's Flail, Countdown Is at One, Sulfuric Vapors ('red spell' read as red Card), Disciples of the Inferno, Lashknife Barrier, Mowu, Pir, Lae'zel); replacement not parsed at all 29.
- (b) already parsed right, census row only 13 (Leyline of Hope, Honor Troll, Heron of Hope, Knight of Dawn's Light, Cleric Class, Bilbo, Wind Crystal, Alhammarret's Archive: GainLife with no `valid_player` has the SAME shape as supported Rhox Faithmender and Pest Rescuer, and the matcher defaults to the source's player, so the "wrong_player" rows look false; also Doc Samson, Dr. M'Benga, Bruvac, Rain of Gore, Force Bubble (unsure)). Releasing them is the census-release question, not a parser phase.
- (c) other entry 2: Mirrormind Crown (X-track), Blind Fury (gap is a different clause).
- (d) other 13: the gap is a different clause of the card (Solid Ground earthbend, Jolene trigger, Conductive Current perpetual, Quest for Pure Flame cost, Aether Refinery pay {E}, Twinning Staff, Don't Try This at Home, Lich, I Call for Slaughter, Rankle and Torbran, Desperate Gambit, Clamilton Estate, Elderscale Wurm set-to). Note I Call for Slaughter and Rankle and Torbran also do not parse their plus-2/plus-1 sentence: a second defect the census hides.
- 10 more family cards have 2-3 gaps (not single-gap): Squid Fire Knight, Dual Doomsuits, Ashiok, Izzet Generatorium, Melira, Hosting Season, Vedalken Squirrel-Whacker, Approach My Molten Realm, Aether Revolt, False Dawn.
## Units (counted by reading; none measured)
- **Damage-event replacements (DamageDone)**: 21 single-gap cards (13 of the 42 are qualifier drops, 8 unparsed, 4 replace-with within them). Clears 15 only as one mixed unit; kinds times/plus/minus/half/set/replace. Needs one engine variant (`Half`, for Ghosts of the Innocent only). Paths: `phase-parser/src/parser/oracle_replacement.rs`, `phase-ast/src/types/ability.rs` (Half), `engine/src/game/replacement.rs`, `phase-ast/data/confirmed-misparses.toml`, parser test file (`oracle_replacement` tests in `oracle_tests.rs`), about 5 paths. Shapes likely above ten, so a cut at ten shapes would give about 12-14 cards (not measured).
- Counters (3 qualifier + 3 unparsed + 3 until-EOT granted by ability = 9), replace-with outside damage (6), dice (3), trigger doubling (2), gain/lose life (Selenia 1): each below 15.
- By modification kind alone (the ticket's cut): times 15, plus 14, replace 10: only times is at 15 and spans damage, life, counters, tokens, so it is not one unit.
- Seam churn at base in the last 14 days: `oracle_replacement.rs` 8 commits, `replacement.rs` 7, `ability.rs` 27 (git log on the hub).
- Open PR overlap: NOT checked. Ticket 07's answer names none for X1-X4 (by file name only) and its research file is not on this host; whether any PR touches `oracle_replacement.rs` is unknown.
## Recommendation (judgement for the chief)
Real but split: only the damage-event unit (about 21 cards, mixed) is a candidate, and its true size is unmeasured. Not a 15+ single-kind unit.
Run a parser probe on the 21 first.
## Not verified
Everything is by reading parsed JSON, no parser run, so (a)/(b) are heuristic (about 10 labels are "unsure": Force Bubble, Nefarious Lich,
Lae'zel, Rain of Gore); `valid_player` default read only for GainLife; the 144 supported-analogue count is a regex on parse_details;
open-PR overlap; whether the "unparsed" cards also have a second defect.
Files: `tools/amount_modifier_pool.py`, `results/25/work/{pool,bucket}.json`, `results/25/work/bucket.py`.

DONE
