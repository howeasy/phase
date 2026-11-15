### P3: Referent-predicate grammar on the target or triggering object

- **Goal:** Support the class of cards whose resolution-time or trigger-time condition asks a question (mana value, subtype or type, colour, attachment, face-down, renowned, historic) about the object an earlier clause targeted or that caused the trigger, expressed through the existing referent condition and existing filter properties.
- **Class:** pool selector id `P3` (`tools/pools.py`, restricted to cards whose referent is a declared target or the triggering object; picks and moved or revealed cards belong to R2/R6).
- **Premise record:** `results/27/premise-P3.md`
- **Scope rule:** where changes may land, as literal paths or directories, no globs:
  - `crates/phase-parser/src/parser/oracle_effect/conditions.rs`
  - `crates/phase-parser/src/parser/oracle_effect/tests.rs`
  - `crates/phase-parser/src/parser/oracle_trigger.rs`
  - `crates/engine/src/game/effects/mod.rs`
  - `crates/engine/src/game/filter.rs`
  - `confirmed-misparses.toml`
- **Architecture decisions:**
  1. One unit: widen the referent-predicate grammar (subject nouns, copula and possessive forms, predicate leaves) that already lowers to `AbilityCondition::TargetMatchesFilter`. Reason: one evaluator and one lowering already own the semantics; per-axis functions would multiply parallel recognisers.
  2. No new `FilterProp` variant and no new `AbilityCondition` variant. Every predicate is expressed with an existing filter property. Reason: a variant would add compiler-forced sites and tip the unit toward the phase-fit threshold; if a predicate cannot be expressed, it is deferred, not given a variant here.
  3. Tense selects the evaluation basis (past tense reads last-known information, present tense reads live state), as for the existing referent predicates. Reason: CR 400.7 and CR 608.2h.
  4. The referent is only what a declared target or the triggering event names. A card picked, revealed or moved by the same resolution is out of this unit. Reason: its binding is R2/R6's decision and must not be decided twice.
  5. Predicates on the ability's own source are not routed here. Reason: they use a different referent and, for intervening-if, a different evaluation time; they belong to the bridge phases.
  6. Shapes are table-driven leaves on the existing predicate axis, not full-sentence tags, so a later leaf is one row.
- **Evidence promised:** a runtime witness per distinct changed parse shape (at most ten shapes) and the exact card list matching the hosted receipt. No yield floor and no acceptance rows here.
- **Addenda file:** `charters/wave-1.addenda/P3.md`
- **Deferrals:** each item and the phase that lands it.
  - Chosen-name predicates ("if that card has the chosen name") -> lands in phase R6
  - Predicates on a card picked, revealed or moved by the resolution (type and mana-value forms on "it" after a reveal, exile-top, put-from-hand) -> lands in phase R2
  - Source-referent status predicates in intervening-if triggers ("if it's enchanted", "if it's equipped" on the trigger's own permanent) -> lands in phase P1b
  - Fixed power/toughness equality on the entering creature in a trigger ("if that creature is 1/1") -> lands in phase P1b
  - Counter-presence predicates on the referent ("has a +1/+1 counter on it") -> lands in phase P1a
  - Colour-count and base-power comparisons ("was all colors", "power was different from its base power") -> lands in phase P1a
  - Predicates needing new object state (paired, unearthed, saddled, crewed) -> lands in phase P1a
  - Event-history and game-state conditions found in the same pool (X1a, P5, P1a members) -> lands in phases X1a, P5, P1a respectively
- **Needs on main:** none
- **Sequence after:**
  - 10637: shares the parse-type-phrase building block that the type-phrase predicates call
  - 10636: same user-owned parser area as 10637
  - N4: both widen predicate recognisers in `conditions.rs` and `filter.rs`; keep them out of the same window or confirm file-disjointness at start (ticket 05 pairs them)
