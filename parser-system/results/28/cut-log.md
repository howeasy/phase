# Cut log: damage-event replacements (ticket 28), base 2e832004770cd2cff377cbdfde86d2c0d3caafb3

## Seams by name (not line numbers)
- Parser: `parse_damage_modification_replacement`, `parse_damage_modification_static`, `parse_damage_modification_phrase`, `scan_damage_modification`,
  `parse_damage_source_filter`, `parse_damage_target_filter`, `scan_combat_scope`, `parse_while_antecedent`, `parse_oneshot_damage_replacement`
  (all `phase-parser/src/parser/oracle_replacement.rs`); shared filter grammar `phase-parser/src/parser/oracle_nom/filter.rs`.
- AST: `DamageModification`, `DamageTargetFilter` {`Player`, `PlayerOrPermanentsControlledBy`, `CreatureOnly`}, `DamageTargetPlayerScope`,
  `ReplacementDefinition` (`damage_source_filter`, `damage_target_filter`, `combat_scope`, `condition`, `expiry`, `shield_kind`) in `phase-ast/src/types/ability.rs`.
- Engine: `matches_damage_target_filter`, `damage_done_matcher`, `damage_done_applier`, `dealt_damage_matcher` (`engine/src/game/replacement.rs`);
  `add_target_replacement::resolve` (installs "this turn" riders into `pending_damage_replacements`).

## Sibling paths for every route a damage replacement can take
| Route | Paths read (all matched through `matches_damage_target_filter` / `damage_done_*`) |
|---|---|
| Stack (spell or ability effect) | `engine/src/game/effects/deal_damage.rs` (builds `ProposedEvent::Damage`, `apply_damage_after_replacement`), `engine/src/game/effects/fight.rs` (installs optional `DamageDone` shields) |
| Combat | `engine/src/game/combat_damage.rs` (collect, replace in batch, deliver phases), `engine/src/game/engine_combat.rs` |
| State-based | `engine/src/game/sba.rs` reads marked damage after the event; no replacement hook of its own. Damage turned into -1/-1 or +1/+1 counters (Soul-Scar, Szadek) reaches it through the counter effect only. |
| Prevention interplay (CR 616.1 order, prevention shields) | `engine/src/game/effects/prevent_damage.rs`, `engine/src/game/effects/create_damage_replacement.rs`, `damage_done_applier` in `replacement.rs`; rulings 4, 11, 12 in the premise file say the affected player chooses the order |
| Save / restore and loops | `engine/src/types/game_state.rs` (`pending_damage_replacements`, serde default, held by value), `engine/src/analysis/resource.rs` and `engine/src/game/ability_scan.rs` (compare / scan the filters), `engine/src/game/coverage.rs`; a new `DamageTargetFilter` variant is additive in serde |
| AI readers | `crates/phase-ai/src/tactical_gate.rs` reads `pending_damage_replacements` (not edited by the unit) |

## Counted scope paths (T2 counting: exclusions applied; `grep` estimate, the sizing was not run)
Entry scope lists 9 paths: oracle_replacement.rs, oracle_nom/filter.rs, oracle_tests.rs, ability.rs, confirmed-misparses.toml, replacement.rs,
add_target_replacement.rs, prevent_damage.rs, tests/integration/ (one new test file expected). Files with exhaustive references to
`DamageTargetFilter` that a new variant could force: `replacement.rs` (one match) and `prevent_damage.rs`; other readers use constructors only.
Expected count 8 to 10, under the 13 of T2.

## Phase-fit result
T1 (two or more units): arguable. Recipient binding, source binding, gates and the instead-form are one theme but several behaviours: treat as T1 true.
T2 (13 or more counted paths): false by the estimate. The gate fires only on T1 AND T2, so it does not fire. Not adjudicated by the
orchestrator; the phase plan's Sizing section decides.

## Distinct parse shapes against the limit of ten (AST reading: a shape is the changed output form)
1 object recipient (Lashknife Barrier, Inquisitor's Flail, Goldnight Castigator) | 2 enchanted-player recipient (Curse of Bloodletting) |
3 union recipient (Disciples of the Inferno, Rankle and Torbran) | 4 spell-on-stack source (Sulfuric Vapors) | 5 mana-value source property (Obosh) |
6 "any" article on a source (Quest for Pure Flame) | 7 as-long-as / Hellbent gate (Anthem of Rakdos, Lyzolda) | 8 instead-form with "that many"
(Soul-Scar Mage, Undead Alchemist, Szadek) | 9 this-turn rider on a targeted source (Overblaze) | 10 until-next-turn rider with anaphoric
scope (Lightning, Jeska). **10 shapes, 17 cards.** Dropped to stay at ten: Equal Treatment (would be an 11th shape: set-to threshold).
Under a stricter reading where each distinct clause wording is a shape (object recipient 3, union 2, instead-form 2 or 3, riders 2), the same cut is
about 15 shapes. The chief must say which reading the limit means; under the strict reading the cut is below 15 cards.

## Class size
24 real single-gap damage-event cards (probe.md); 17 in the cut; 7 deferred to DE2 (Equal Treatment, Ghosts of the Innocent, Underdark
Beholder, Elderscale Wurm, Goblin Bowling Team, Triple Threat, Eye for an Eye). The 17 are above 15 by 2 with no slack: Jeska and Lightning (anaphoric
rider) and Overblaze (target plus duration) are the likeliest to hide a second defect (Jeska's `[-X]` "up to three targets" parses as one `Any` target);
without those three the cut is 14. Not measured by implementation.

## Open-PR overlap
Not checked: no network and no `gh` allowed. From the hub clone at the base, in the 14 days to the base commit: `oracle_replacement.rs` 8
commits, `replacement.rs` 7, `ability.rs` 27, `add_target_replacement.rs` 5, `oracle_tests.rs` 11, `deal_damage.rs` 3, `combat_damage.rs` 1,
`filter.rs` 1, `confirmed-misparses.toml` 5 (`git log --since=2026-10-31 --oneline 2e83200477 -- <file> | wc -l` on `/storage/projects/parser-m0/phase`).
The user's open PRs 10636 and 10637 are named in the map; whether either touches these paths is not verified.

## Time per step (wall clock on minto-4, 2026-11-14)
Started 19:25:31, last file written 19:38 (system clock, about 13 min in total): worktree creation under 1 min; cold `cargo build` of `oracle-gen` 6m42s;
`oracle-gen --filter` 0.9 s; the rest is reading and writing (not timed separately). Far under the 120-minute limit.

## Recommendation
The class is real but thin: 24 real cards, 17 in a ten-shape cut, and the cut clears 15 only under the AST reading of "shape" and with no slack.
Recommend: charter DE1 as cut only if the chief accepts the AST reading and the ten-shape limit is not stretched; otherwise do not schedule it as a
card-facing phase. Two census rows (Force Bubble, Nefarious Lich) parse right and belong to the census-release question, not to this phase.
