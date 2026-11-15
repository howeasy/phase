# Report 15: reality check of the P3 pool (base 2e83200477, minto host, baseline worktree, no builds)
**Result: the pool of 80 is 46 real referent-condition gaps, 7 already in the parse, 14 another entry's, 13 other. No single predicate kind clears 15; the largest are status (14) and type (13).**
Commands (python3 -I, from the project root): `results/15/work/p3_clauses.py` (pool via `tools/pools.py`, same 80 cards as
`results/04/pools.json`, checked) -> `probe.py out/card-data.json p3_single.json probe.json` (clause + condition node types + Unimplemented
nodes in the parsed card) -> `bucket.py probe.json bucket.json`. Re-run from clean gave identical `bucket.json`.
| Bucket | Cards | Meaning |
|---|---|---|
| a real gap | 46 | type 13, status 14, mana value 8, chosen name 6, P/T or counters 4, colour 1 |
| b condition already parsed | 7 | Summoner's Sending, Savage Swipe, Emperor Apatzec Intli IV, Transmute Artifact, Semblance Scanner, Fisher's Talent, The Flood of Mars: census row only (judged from the parsed condition node by reading) |
| c other entry | 14 | X1a "would be put into graveyard" 5 (Vohar, Jace, Sins of the Past, Quintorius, Wrexial); P5 event history 5; P1a game-state (phase, life total) 4 |
| d other | 13 | spell-target sets, copy exceptions, rarity/art/text-box, quoted perpetual ability, "outside the game", etc. |
No bucket for "referent bound wrongly (R-track)" was found among these 80 by reading: the referent is bound in the parse of every b card
and in most a cards; whether it is bound correctly at runtime is not verified.
**Seams verified by name (all in `crates/phase-parser/src/parser/oracle_effect/conditions.rs`):** `parse_its_a_type_condition`,
`parse_target_reflexive_property_condition` with `parse_reflexive_object_property` (tapped, untapped, attacking, blocking, mana value),
`parse_target_pt_threshold_condition` (counters deliberately fail closed, per its doc comment), `parse_anaphoric_status_predicate`
(only `tapped` and `suspected`), `parse_target_type_membership_condition`. The engine side already has `AbilityCondition::TargetMatchesFilter`
and `RevealedHasCardType`; `TargetFilter::HasChosenName` and `FilterProp::{FaceDown,Renowned,Historic,Tapped,Suspected}` exist
(`phase-ast/src/types/ability.rs`). No `FilterProp` was found for rarity, paired, unearthed. Line numbers omitted on purpose (they age).
**Units under the phase-fit rule (by reading, no compiler):** the machinery is a family of per-axis functions in one file, so the natural
units are per axis: type 13 (5 of them reach a moved/revealed card), status 14 (only 3 use an existing prop: face down, renowned, historic;
enchanted/equipped is 4 more, whether `EnchantedBy`/`EquippedBy` fit "it's equipped" is not verified; the rest need new state), mana value 8,
chosen name 6, P/T and counters 4. **No unit clears 15.** Only if the phase is one "anaphoric predicate on `TargetMatchesFilter` with an
existing or small new `FilterProp`" unit does it pass: type + mana value + counters + 3 existing-prop statuses = 28, ceiling, not a promise. That is
a judgement call for the chart, and the T1 test (two units) would then likely fail. Expected paths: `conditions.rs`, `phase-ast/.../ability.rs`
(new `FilterProp` variants), engine `game/filter.rs`, engine `game/effects/mod.rs`, `confirmed-misparses.toml`, one integration test: 4 to 6
(not counted by a compiler).
**R2/R6 dependency:** 33 of the 46 real-gap cards refer to a declared target, a trigger subject or a spell, and can land without R2 and R6.
The 13 that read a card picked, revealed or moved at resolution (all 6 chosen-name cards, Goblin Savant, Frost Augur, Storm Elemental,
Howlpack Piper, Nivix, Rashmi, Yennett) need R2/R6, matching the roadmap. The P3 pool without them is 33 at most, split over axes, so it is
well short of 15 per unit.
**Rerun needs:** the baseline coverage and card data at `out/`, `tools/pools.py`, a changed base means re-reading the judgement table in `bucket.py`
(the card-to-bucket table is hand-written; the scripts only extract and check). A parser probe per kind on a fleet host would turn "present" and "gap" from reading into evidence.
**Not verified:** whether each a-card fails because of its predicate (no parser run; Swallow cards may also fail on later clauses); the 7 b cards
are right at runtime (Tezzeret's parsed condition looked wrong, a `Subtype("artifact")` filter, so it was put in a); bucket judgements are one reader's;
the R2/R6 split is by reading; Chic's "sophisticated" was not looked up; scope path count; PR overlaps (not re-checked).
Files: `results/15/work/{p3_clauses,probe,bucket}.py`, `p3_single.json`, `probe.json`, `bucket.json`; `results/15/map-line.md`.
DONE
