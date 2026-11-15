# Wave 1 charter

Wave: 1
Charter base: 2e83200477   <!-- provenance only, not a claim about the code -->
Status: draft (not yet reviewed)

## Overview

Three phases that each fix a class of cards through the parser (and, where named, the engine), chosen after the pools were
re-measured against what each really holds: R4 (a player named by an antecedent is the actor or recipient of the following
effect), P3 (a condition about a declared target or the triggering object) and DE1 (damage replacements that carry every qualifier
of their text). Cap: at most two phase PRs open upstream at once. Each phase is an ordinary single-phase run branched from
upstream main (`docs/adr/0001-phases-are-independent-single-phase-runs.md`). The census-release track (rows deleted from
`confirmed-misparses.toml` after two blind readings and runtime witnesses) is outside this charter until a verified batch exists.

`crates/phase-ast/data/confirmed-misparses.toml` is a shared registration file: every phase deletes the rows it fixes, so overlap
on it does not count against the file-disjoint rule. The same holds for the integration test directory and its module list
(`crates/engine/tests/integration/main.rs`): a phase's new test files are new files and never overlap another phase's.

A distinct changed parse shape is one signature of the coverage parse comparison (`coverage-parse-diff`), the count the hosted
receipt reports. Each phase changes at most ten. If a phase's first local receipt shows more, the phase is split at its plan,
not widened.

## Queue

Order and window of two. Two phases may be open together only if their scope rules share no file other than the shared
registration file above (measured at cut time from the scope rules below):
- P3 and DE1 share no other file: they are the first window.
- R4 shares `oracle_trigger.rs` and `oracle_effect/tests.rs` with P3 and `oracle_replacement.rs` with DE1: it opens after both
  have merged, or after the overlap is re-measured at its start.

1. P3 Referent-predicate grammar on the target or triggering object
2. DE1 Damage replacements carry every qualifier of their text
3. R4 Projected-player subjects and recipients

## Phases

### P3: Referent-predicate grammar on the target or triggering object

- **Goal:** Support the class of cards whose resolution-time or trigger-time condition asks a question (mana value, subtype or type, colour, attachment, face-down, renowned, historic) about the object an earlier clause targeted or that caused the trigger, expressed through the existing referent condition and existing filter properties.
- **Class:** pool selector id `P3` (`tools/pools.py`, restricted to cards whose referent is a declared target or the triggering object; picks and moved or revealed cards belong to R2/R6). At the charter base the class is the card list `results/premise/lists/P3.txt` (the cut of the pool by hand, frozen); the selector is provenance, not a query that reproduces the list.
- **Premise record:** `results/premise/P3-premise.md` (base, MTGJSON version and hash, card list, every ruling verbatim)
- **Scope rule:** where changes may land, as literal paths or directories, no globs:
  - `crates/phase-parser/src/parser/oracle_effect/conditions.rs`
  - `crates/phase-parser/src/parser/oracle_effect/tests.rs`
  - `crates/phase-parser/src/parser/oracle_trigger.rs`
  - `crates/engine/src/game/effects/mod.rs`
  - `crates/engine/src/game/filter.rs`
  - `crates/engine/tests/integration/`
  - `crates/phase-ast/data/confirmed-misparses.toml`
- **Architecture decisions:**
  1. One unit: widen the referent-predicate grammar (subject nouns, copula and possessive forms, predicate leaves) and lower every predicate to `AbilityCondition::TargetMatchesFilter`. Reason: centralize semantics in one evaluator and lowering authority rather than parallel per-axis recognizers.
  2. No new `FilterProp` variant and no new `AbilityCondition` variant. Every predicate is expressed with an existing filter property. Reason: a variant would add compiler-forced sites and tip the unit toward the phase-fit threshold; if a predicate cannot be expressed, it is deferred, not given a variant here.
  3. The evaluation basis of a referent predicate (current state or last-known information) is chosen by where the referent is when the predicate is evaluated, as CR 608.2h states: current information while the object is in the public zone it was expected to be in, last-known information once it has left it or the effect moved it to a hidden zone. It is never chosen by the clause's tense. One last-known-information switch in the evaluator is the single authority; a present-tense predicate on a referent that has departed (a countered spell's trigger resolving afterwards) reads last-known information. Reason: CR 608.2h and CR 400.7.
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
  - Enters-with amounts shaped by a referent (Chief Montgomery Scott, Semester's End) -> lands in phase W2R
- **Needs on main:** none
- **Sequence after:**
  - PRs 10636 and 10637: both edit `crates/engine/src/game/effects/mod.rs`, which is in this scope
  - any later phase that widens predicate recognisers in `conditions.rs` and `filter.rs` (N4 if chartered): not in the same window

### DE1: Bind source, recipient and gate qualifiers on damage replacements

- **Goal:** Make the damage-event replacements whose arithmetic or replacement effect has a typed form carry every qualifier
  of their Oracle text (who deals the damage, who or what receives it, when it applies), and parse the "instead, that many" forms that
  replace damage with another effect, so the class of cards with such a replacement is supported.
- **Class:** pool selector id `tools/amount_modifier_pool.py` (damage-event kind), narrowed by the parser probe recorded in the premise record.
  At the charter base the class is the card list `results/premise/lists/DE1.txt` (the cut of the pool by hand, frozen); the selector is provenance, not a query that reproduces the list.
- **Premise record:** `results/premise/DE1-premise.md` (base, MTGJSON version and hash, card list, every ruling verbatim); the
  parser probe is `results/28/probe.md`. Pointer only.
- **Scope rule:** where changes may land, as literal paths:
  - `crates/phase-parser/src/parser/oracle_replacement.rs`
  - `crates/phase-parser/src/parser/oracle_nom/filter.rs`
  - `crates/phase-parser/src/parser/oracle_tests.rs`
  - `crates/phase-ast/src/types/ability.rs`
  - `crates/phase-ast/data/confirmed-misparses.toml`
  - `crates/engine/src/game/replacement.rs`
  - `crates/engine/src/game/effects/add_target_replacement.rs`
  - `crates/engine/src/game/effects/prevent_damage.rs`
  - `crates/engine/tests/integration/`
  - Standing inclusion classes (compiler-forced sites, shared registration files, comment-only edits) are implied.
- **Architecture decisions:**
  1. **One recipient authority.** A damage replacement's recipient is a typed `DamageTargetFilter` value, extended to express a
     host-relative object recipient (this creature, equipped creature, a creature you control), an enchanted-player scope, and a union of
     recipient legs (creature, battle, opponent, player). Reason: `matches_damage_target_filter` is designated the single authority every
     route (stack, combat, prevention shields) evaluates a recipient through, so a new recipient form is added there and nowhere else.
  2. **Source qualifiers use the shared typed-filter grammar.** "A red spell", "with an odd mana value" and the article "any" in "any source
     you control" are bound by the same filter grammar other phrases use, never by damage-specific string cases. Reason: this keeps
     the noun-phrase work of Track N from forking.
  3. **Gates reuse the replacement condition surface.** "As long as <condition>" and ability-word-prefixed gates (Hellbent) on a damage
     replacement lower to `ReplacementCondition`, by extending the existing antecedent reader. Reason: one condition type for replacements.
  4. **A replacement that substitutes another effect for damage is a replacement, not a prevention.** "If a source would deal damage ...,
     put that many counters instead" (Soul-Scar Mage) is a CR 614.1a replacement, not a CR 615.1a prevention, so it applies even when the
     damage cannot be prevented. The phase must not encode it as a prevention shield: whatever representation carries it keeps
     replacement semantics, an execute that reads the event amount, and the source filter, combat scope and recipient filter. If no
     existing representation has those semantics, the phase extends the replacement-with-execute form; it does not reuse the shield.
     Reason: CR 614.1a against CR 615.1a and CR 615.12.
  5. **Riders stay `AddTargetReplacement`.** "This turn" and "until your next turn" damage riders carry the recipient scope on the replacement
     definition and the duration on the effect. Reason: no second install path.
  6. **Fail closed.** A qualifier the grammar cannot bind makes the replacement unparsed (an honest gap) and never a widened replacement.
     Reason: widening silently doubles damage for every source and recipient.
  7. **No change to damage ordering.** Choice among several applicable replacements (CR 616.1) and the combat batch phases are untouched;
     every new form reaches them only through the matcher in decision 1.
- **Evidence promised:** a runtime witness per distinct changed parse shape (at most ten shapes) and the exact card list matching the
  hosted receipt. No yield floor and no acceptance rows here.
- **Addenda file:** `charters/wave-1.addenda/DE1.md`
- **Deferrals:** each item and the phase that lands it.
  - Half-rounded-down damage (a new modification form) -> lands in phase DE2
  - Fixed-amount override with a threshold and "any source" this-turn rider (set damage to 2) -> lands in phase DE2
  - Counter-removal replacement of damage with a failure branch ("if you can't, sacrifice it") -> lands in phase DE2
  - Life-floor replacement gated by "as long as" -> lands in phase DE2
  - Die-roll addend, commander-damage multiplier and next-time chosen-source redirect -> lands in phase DE2
  - Haste granted to created tokens (the other clause of one scheme card) -> lands in phase R1
  - Perpetual wrapper around a damage replacement -> lands in phase A1
  - DE2 is a follow-on of this class, cut only when it is next (wave 2); it does not exist as a charter entry yet.
- **Needs on main:** none
- **Sequence after:**
  - any later phase that widens the typed-filter grammar in `crates/phase-parser/src/parser/oracle_nom/filter.rs` (N1 if chartered): not in the same window
  - PR 10637: edits `crates/phase-ast/src/types/ability.rs`, which is in this scope

### R4: Projected-player subjects and recipients

- **Goal:** a player named by an antecedent (an iteration or phase scope, a trigger's event player, a moved object's owner, a revealed-hand player) is the actor or recipient of the effect that follows ("that player shuffles", "its owner shuffles it", "that player may pay", "that player chooses ... then sacrifices", "that player skips that turn").
- **Class:** pool selector id `R4` (the `R4` entry of `tools/pools.py`), cut to the projected-player-as-subject unit (consumers K6 and K7 of `results/11/work/final.json`, minus the deferred shapes below). At the charter base the class is the card list `results/premise/lists/R4.txt` (the cut of the pool by hand, frozen); the selector is provenance, not a query that reproduces the list.
- **Premise record:** `results/premise/R4-premise.md` (base, MTGJSON version and hash, card list, every ruling verbatim).
- **Scope rule:** where changes may land:
  - `crates/phase-parser/src/parser/oracle_effect/subject.rs`
  - `crates/phase-parser/src/parser/oracle_effect/mod.rs`
  - `crates/phase-parser/src/parser/oracle_effect/imperative.rs`
  - `crates/phase-parser/src/parser/oracle_effect/tests.rs`
  - `crates/phase-parser/src/parser/oracle_effect/subject_actor_tests.rs`
  - `crates/phase-parser/src/parser/oracle_ir/context.rs`
  - `crates/phase-parser/src/parser/oracle_replacement.rs`
  - `crates/phase-parser/src/parser/oracle_trigger.rs`
  - `crates/engine/src/game/effects/shuffle.rs`
  - `crates/engine/src/game/effects/pay.rs`
  - `crates/engine/tests/integration/`
  - `crates/phase-ast/data/confirmed-misparses.toml`
- **Architecture decisions:**
  1. The projected player is carried as the existing player-reference vocabulary (`ControllerRef` / `TargetFilter` player variants) and bound at the one place a subject phrase is lowered to its effect; no new antecedent type and no per-card branch. Reason: the roadmap says R4 extends the existing binder and controller grammar.
  2. A downstream effect that acts on a library or a payment (shuffle, pay) takes the same player the preceding move or subject named, rather than a separate default; resolve the effect's target through the shared player-reference authority. Reason: one resolution authority, so every pause, resume, answer and replay route that preserves the scoped player preserves this one.
  3. Every player reference the phase emits must survive each route a reference can take: trigger-time scope stamping, resolution-time referent binding, the optional-effect accept path, the replacement-event path, per-player fan-out, and state save/restore.
  4. Engine changes are limited to resolvers that must read the bound player; they are in scope only where a parse shape cannot be supported without one.
  5. Plural projections ("those players shuffle") bind per member, not to a single declared slot.
- **Evidence promised:** a runtime witness per distinct changed parse shape (at most ten shapes) and the exact card list matching the hosted receipt. No yield floor and no acceptance rows here.
- **Addenda file:** `charters/wave-1.addenda/R4.md`
- **Deferrals:**
  - possessed-zone owner binding (`ZoneQual::OtherPoss`) -> lands in phase R4b (to be added to the roadmap; the chief assigns it a wave)
  - "that player gains control of enchanted creature" (gain-control recipient) -> lands in phase R4b
  - copy / cast by the projected player ("that player copies it", "that player may cast that card") -> lands in phase R4b
  - damage doubled for the projected player by a replacement ("deals double that damage to that player": Curse of Bloodletting) -> lands in phase DE1
  - damage dealt to the projected player by an effect ("deals N damage to defending player") -> lands in phase R4b
  - "target creature attacks that player each combat" (attack-requirement player) -> lands in phase R4b
  - discard-after-reveal-and-choose ("that player discards that card") -> lands in phase R2
  - per-opponent choice (each opponent chooses) -> lands in phase C4a
  - conditions about a declared target or the triggering object -> lands in phase P3
  - revealed- or exiled-set continuations -> lands in phase R2
- **Needs on main:** none
- **Sequence after:**
  - P3 and DE1: shared files `crates/phase-parser/src/parser/oracle_trigger.rs`, `crates/phase-parser/src/parser/oracle_effect/tests.rs` and `crates/phase-parser/src/parser/oracle_replacement.rs` (see Queue)
  - PR 10540: shares `oracle_effect/mod.rs` (different functions; textual conflicts only)

## Later phases named as landing phases

These are named so every deferral above names a landing phase; none is part of this charter and none is cut yet: R1, R2, R4b
(follow-on of R4: possessed-zone owner binding, gain-control recipient, copy or cast by the projected player, damage dealt to the
projected player, attack requirement), R6, P1a, P1b, P5, X1a, A1, C4a, DE2 (follow-on of DE1), and W2R (the wave-2 residual: cards
of the classes above that no chartered phase claims, re-measured when wave 2 is cut). Each is cut only when it is next.

## Drift rules (copy unchanged)

- Drift that leaves every decision standing: one line in the phase's addenda file.
- Drift that breaks a decision the remaining phases rest on: re-charter only the phases not yet accepted.
- When in doubt, write the addendum. Accepted phases are never reworked in place.
- At each phase's start, re-run the seam-drift check and the pool selector. No time-based expiry.

## Review log

One line per round: `round <n>, <date>, <reviewer>: <n corrections> / <n decisions>`. Certified means a round whose
findings are all corrections. Three rounds without certification: stop and ask the user.
