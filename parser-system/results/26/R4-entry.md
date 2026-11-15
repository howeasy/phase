### R4: Projected-player subjects and recipients

- **Goal:** a player named by an antecedent (an iteration or phase scope, a trigger's event player, a moved object's owner, a revealed-hand player) is the actor or recipient of the effect that follows ("that player shuffles", "its owner shuffles it", "that player may pay", "that player chooses ... then sacrifices", "that player skips that turn").
- **Class:** pool selector id `R4` (the `R4` entry of `tools/pools.py`), cut to the projected-player-as-subject unit (consumers K6 and K7 of `results/11/work/final.json`, minus the deferred shapes below).
- **Premise record:** `results/26/premise-R4.md`.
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
  2. A downstream effect that acts on a library or a payment (shuffle, pay) takes the same player the preceding move or subject named, rather than a separate default; the effect's resolver keeps resolving its target through the shared player-reference authority. Reason: one resolution authority, so every pause, resume, answer and replay route that already preserves the scoped player preserves this one.
  3. Every player reference the phase emits must survive each route a reference can take: trigger-time scope stamping, resolution-time referent binding, the optional-effect accept path, the replacement-event path, per-player fan-out, and state save/restore. The phase plan enumerates these (see `results/26/cut-log.md`, sibling paths) and ships a runtime witness for each distinct shape.
  4. Engine changes are limited to resolvers that must read the bound player; they are in scope only where a parse shape cannot be supported without one.
  5. Plural projections ("those players shuffle") bind per member, not to a single declared slot.
- **Evidence promised:** a runtime witness per distinct changed parse shape (at most ten shapes) and the exact card list matching the hosted receipt. No yield floor and no acceptance rows here.
- **Addenda file:** `charters/wave-1.addenda/R4.md`
- **Deferrals:**
  - possessed-zone owner binding (`ZoneQual::OtherPoss`) -> lands in phase R4b (to be added to the roadmap; the chief assigns it a wave)
  - "that player gains control of enchanted creature" (gain-control recipient) -> lands in phase R4b
  - copy / cast by the projected player ("that player copies it", "that player may cast that card") -> lands in phase R4b
  - damage dealt to or doubled for the projected player ("deals double that damage to that player", "deals N damage to defending player") -> lands in phase R4b
  - "target creature attacks that player each combat" (attack-requirement player) -> lands in phase R4b
  - discard-after-reveal-and-choose ("that player discards that card") -> lands in phase R2
  - per-opponent choice and referent-state conditions -> lands in phase P3
  - revealed- or exiled-set continuations -> lands in phase R2
- **Needs on main:** none
- **Sequence after:**
  - PR 10636: shared seam `resolve_pronoun_target` and the parse-context antecedent rule
  - PR 10637: shared seam `resolve_pronoun_target` and the type-phrase folding rule
