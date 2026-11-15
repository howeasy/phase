# Cut log: R4 projected-player unit (base 2e83200477, baseline worktree on minto-1)

## Method
Read engine-planner Charter mode and the review-engine-plan charter checklist in `/storage/projects/parser-m0/wt/baseline/.claude/skills/`. Inputs: `results/11/REPORT.md`, `results/11/work/final.json`, ROADMAP R4, ticket 07, `out/card-data.json` (parse export). No build, no parser run. Unit = final.json rows with consumer K6 (17) or K7 (11) = 28 (`unit-cards.json`).

## Seams verified by name (grep, baseline worktree)
Present: `subject_player_antecedent` (`oracle_effect/subject.rs`), `subject_player_reference`, `bind_player_recipient_to_possessive_actor`, `stamp_subject_actor`, `inject_subject_target` (`oracle_effect/mod.rs`), `relative_player_scope` field (`oracle_ir/context.rs`), `resolve_pronoun_target` (`oracle_target.rs`, not edited by this cut), `ControlClausePossessor` (`oracle_nom/enters_under.rs`, not edited), `resolve_player_for_context_ref` (`engine/src/game/effects/mod.rs`), `Effect::Shuffle` resolver (`engine/src/game/effects/shuffle.rs`).
The pool seam `oracle_nom/target.rs` named in `tools/pools.py` is not in scope (ticket 11).
Observed in the parse export (not a charter claim): for Deglamer, Unravel the Aether, Inferno Hellion, Living Library, Lembas, Perish the Thought the move carries the owner or declared player as actor while the following `Shuffle` target is `Controller`.

## Sibling paths a player reference can take (read at base; the maintainer traces each)
1. Trigger build: `build_triggered_ability` stamps `scoped_player` = active player for `TriggerMode::Phase` (`engine/src/game/triggers.rs`). Cards: Fraying Line, Umbilicus, Ley Line, Lavabrink Floodgates, Archfiend of Depravity.
2. Resolution-time binding: `bind_resolving_ability_referents` (`game/stack.rs`) stamps `scoped_player` from a DamageDealt / AttackersDeclared event or a lone player target. Cards: Crashing Boars (attack trigger), Pardic Dragon (cast trigger: no stamp for a cast event seen).
3. Optional accept: `WaitingFor::OptionalEffectChoice` and `active_optional_effect_frame`; on accept `engine_payment_choices.rs` stamps `scoped_player` = promptee. Cards: Fraying Line, Umbilicus, Ley Line, Lavabrink ("may").
4. Replacement events: `engine_replacement.rs` stamps `distinct_scoped_player` on the replacement chain (two sites). Cards: Stranglehold, Trouble in Pairs, Darksteel Colossus.
5. Per-player fan-out and iteration: `game/effects/mod.rs` (`set_scoped_player_recursive` at the fan-out and remaining-seat sites), `choose_one_of.rs`, `sacrifice.rs`, `bounce.rs`, `discard.rs`, `exile_top_card_contest.rs`, `forage.rs`, `mana_abilities.rs`. Cards: Gomazoa (plural owners), Archfiend, Gideon's Triumph.
6. Resolvers that read the filter: `resolve_player_for_context_ref` (shuffle, pay); Shuffle's own `ParentTargetSlot` and tracked-set arms.
7. Save/restore and replay: `ResolvedAbility.scoped_player` and `original_controller` are serde fields (`skip_serializing_if` None) in `types/ability.rs`; the field comment says runtime-only. Whether a snapshot taken mid-prompt (OptionalEffectChoice pending frame) round-trips the stamp: NOT verified.
8. Retarget: `retarget_completion.rs` lists `ParentTargetOwner` and `ScopedPlayer` among position-dependent refs; a retargeted spell with owner-actor shuffle (Deglamer) goes through it. Not read in depth.
9. Coverage rendering: `game/coverage.rs` prints `ScopedPlayer` as "that player's"; a new filter variant would need an arm. No variant planned.
Pause points with no player reference: not enumerated further.

## Counted scope paths (by reading, not measured)
12 literal entries in R4-entry.md: 8 parser (subject.rs, mod.rs, imperative.rs, tests.rs, subject_actor_tests.rs, context.rs, oracle_replacement.rs, oracle_trigger.rs), 2 engine resolvers, 1 integration test directory, 1 toml. Phase-fit T1 (many units) not firing: one unit by my shape grouping, but ten shapes plus mixed antecedents makes T2 (path count) borderline; engine files are included conditionally and may drop out after a probe. Not measured.

## Phase-fit result
Heuristic only: one behaviour ("the projected player acts") over 10 shapes, 23 cards of the 28. Risk: shape 8 may split and exceed the ten-shape bar; shape 2 may already parse right. A parser probe per shape is required before the plan.

## Overlap against open PRs and other cuts
Ticket 07 does not list R4 among entries touched by 10636, 10637, 10574, 10540, 10477, 10752, 10740. Its function-level findings name `zone_pipeline.rs`, `effects/mod.rs` (engine, R2/R6) and `oracle_target.rs`. This scope has `oracle_effect/mod.rs` and `engine/.../effects/shuffle.rs`, `pay.rs`, not `effects/mod.rs` or `oracle_target.rs`. File-level overlap with the PRs: NOT verified (no network; PR diffs not fetched). Overlap with the pair partner and P3/N4 cuts (results 27, 28 empty at this time): NOT verified.

## Choices the chief should know
- ROADMAP R4 says "Needs on main: R1". R1 is not in wave 1, so the entry says `none`; the unit's wordings use "that player/its owner", not R1's chained "it". Not verified by a probe.
- Landing phase "R4b" for four deferred shapes and the possessed-zone unit does not exist in the roadmap; "R2" for discard-after-reveal and set continuations and "P3" for per-opponent conditions follow ticket 11's bucket labels. The damage-to-projected-player shape may instead belong to ticket 28's damage-event phase.
- Counts of 15 cards in the possessed-zone unit and 23 in this cut are heuristic.

## Time per step (`date` readings on minto-1)
Start 19:25:06; seam grep done 19:25:58; engine path grep 19:26:10; overlap and scope checks 19:26:47; entry, shapes and log written by 19:27:29. About 2.5 minutes by the clock (tool time only; the clock may not include model thinking).

## Not verified
Everything under "by reading". No rulings beyond the 12 in premise-R4.md read. No hostile-fixture census.
