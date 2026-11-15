# Cut log, phase P3 (base 2e83200477, minto-3, read-only, no builds)
Method: engine-planner charter mode + review-engine-plan charter checklist read from `wt/baseline/.claude/skills/`. Times per step were not recorded (no `date +%s` kept); not reconstructed.

## 1. Seams verified by name (`crates/phase-parser/src/parser/oracle_effect/conditions.rs` unless noted)
`parse_target_reflexive_property_condition` + `parse_reflexive_object_property` (tapped, untapped, attacking, blocking, mana value, P/T, dealt damage), `parse_target_anaphoric_subject` (it, that creature/permanent/card), `parse_target_anaphoric_tense_polarity` (was, had, is), `parse_target_pt_threshold_condition` (possessive and "has" P/T; doc comment says counters stay fail-closed), `parse_target_color_condition` (colour + optional "creature"), `parse_target_type_membership_condition`, `parse_demonstrative_noun` (no "spell" noun), `parse_anaphoric_status_predicate` (suspected, tapped only), `parse_its_a_type_condition`. Engine: `AbilityCondition::TargetMatchesFilter { filter, use_lki, subject_slot }` evaluated in `crates/engine/src/game/effects/mod.rs` (`evaluate_condition`; referent order: attachment host, first object target, triggering source).
Filter props that exist in `crates/phase-ast/src/types/ability.rs`: `Cmc`, `Counters`, `PtComparison`, `HasColor`, `FaceDown`(in `filter.rs` match arms), `Renowned`, `Historic`, `HasAttachment`, `Suspected`, `Tapped`. Not found: paired, unearthed, saddled-by-colour, host/augment (host is a subtype; augment a keyword).

## 2. Sibling routes by which a condition about a referent is evaluated
1 `AbilityCondition::TargetMatchesFilter` (this unit). 2 `RevealedHasCardType` (last revealed / last moved card): R2. 3 `ZoneChangedThisWay` / `ZoneChangeObjectPredicate` (zone-change-event nouns; present tense only for divergent nouns). 4 `CostPaidObjectMatchesFilter`. 5 `DiscardedCardMatchesFilter`. 6 `SourceMatchesFilter` / `SourceIsTapped` (self referent). 7 `TriggerCondition` intervening-if (oracle_trigger.rs). 8 `QuantityCheck` with `ObjectScope::Target`/`EventSource`. 9 `lower_instead_condition` ("instead" gates re-lower the same condition). Routes 2, 6, 7 decide Deferrals. Whether routes 3 and 9 swallow any unit shape (e.g. "that spell" present-tense) was not tested.

## 3. Scope and new variants
No new `FilterProp` variant is needed by the chosen unit, so no scratch worktree `p3-scratch` was created and no compiler list exists. Scope paths: 6 listed, 5 counted by T2 after exclusion if `confirmed-misparses.toml` and tests are fixtures/data (conservative count 6; not compiler-counted). Whether `crates/engine/src/game/filter.rs`, `effects/mod.rs` and `oracle_trigger.rs` are needed at all is unknown without a parser probe; they are listed as the places the evaluator and trigger envelope could need a change.

## 4. Distinct parse shapes changed (10, limit 10)
1 "that <spell/permanent>'s mana value was/is N or less/greater" (possessive); 2 "that spell has mana value N or greater"; 3 "that spell is a <subtype>"; 4 "it's a permanent spell"; 5 "it's a <colour> card"; 6 "it's a <subtype> or has <keyword>"; 7 "it's equipped" (target); 8 "it's face down"; 9 "it's renowned"; 10 "it was historic" (enchanted permanent leaving, trigger).
Cards per shape: 1:4 (Reject Imperfection, Carnivorous Canopy, Vindictive Triumph, Sound the Trumpets), 2:2 (Prismari Apprentice, Herald of Ilharg), 3:1 (Toph), 4:1 (Nalfeshnee), 5:1 (Tamiyo), 6:2 (Success!, Really Epic Punch), 7:1 (Awaken the Sleeper), 8:1 (Showstopping Surprise), 9:1 (Enshrouding Mist), 10:1 (Curator's Ward). Total 15.

## 5. Phase-fit
T1 (two or more units): no, one unit by decision 1. T2 (13+ paths): no, at most 6. The conjunction does not fire. Verdict is by reading, not Sizing measurement.

## 6. Overlap with open PRs
Ticket 07 listed no in-flight PR on P3 files by function name; not re-checked now (no network). `parse_type_phrase_folding` is called by shapes 3 and 4 and edited by 10637, hence Sequence after.

## 7. Dropped from the 28 ceiling, with reason
Tezzeret (artifact creature): parse shows it bound to `RevealedHasCardType`, a referent-routing problem (R2). 6 chosen-name cards (R6). Goblin Savant, Frost Augur, Storm Elemental, Howlpack Piper, Nivix, Rashmi, Yennett (R2/R6). Warchanter Skald, Krond, Tetsuo (source referent, P1b). Sigil Captain (trigger P/T, P1b). Marcus, Jhoira's Timebug (counters, P1a). Jenson, Jason Bright (P1a). Chief Montgomery Scott, Semester's End (enters-with riders, not assigned).

## 8. Could not verify
- Whether any card fails ONLY on the predicate (no parser run); Curator's Ward lives in a trigger intervening-if, which may need `oracle_trigger.rs` work or fall to P1b, dropping the unit to 14 (below the 15 floor).
- Evaluator behaviour for stack objects and LKI for mana value (shapes 1, 2).
- Whether "spell" as a referent noun collides with route 3 or the effect-chain subject rules.
- Rulings: taken from `out/card-data.json`, not AtomicCards.json (missing at the baseline path).
- 15 equals the minimum, by count and by one reader's judgement; the unit is marginal.
