# Ticket 11: reality check of the R4 pool (base 2e83200477; no parser run, no build)

Did: adapted ticket 08's method. `work/r4_clauses.py` (R4 selector from `tools/pools.py`) -> 145 single-gap clauses;
`bucket.py` (clause rules + parsed-card markers in `out/card-data.json`) -> `effect_check.py` (does the effect carrying the
clause's verb name the projected player, or default to the controller) -> `final.py`. Rerun from project root:
`python3 -I results/11/work/{r4_clauses,bucket,effect_check,final}.py` (arguments in each docstring); reran, same counts.

## Buckets (145 cards, one each, heuristic)
- (a) real R4 gap: 56 (39%): 15 possessed-zone owner binding + 41 projected player as actor/recipient/controller.
- (b) projection present: 43: 24 effect-level marker, 18 owner moves the engine defaults to the owner (CR 400.3), 1 partial.
- (c) another entry's seam: 44: 27 per-opponent choice / "unless" / referent-state conditions (P3, P4,
  `per_opponent_choice.rs`), 15 revealed- or exiled-set continuations (R2, C5), 2 perpetual (A1/A2).
- (d) other: 2 (Planeswalker's Mischief, Kheru Spellsnatcher: Unimplemented elsewhere in the parse).
Card-level markers alone gave b=70 and were wrong (hand-checked: Nurgle's Conscription, Thieving Amalgam, Ember Gale,
Lembas, Umbilicus), so the effect-level check was added and all possessed-zone clauses are kept as gaps.

## Units (a), consumers in `work/final.json`
- U1 possessed-zone owner binding, 15 cards: search/look/exile-zone/manifest ~8, target card in that player's zone ~4,
  quantity in that zone ~3. Seam `ZoneQual::OtherPoss` in `parse_zone_suffix_nom`/`parse_zone_qual` (`parser/oracle_target.rs`):
  emits no `Owned`, unlike `Their`, `TargetPlayer`, `Opponent`. About 6 scope paths by reading (`oracle_target.rs`,
  `oracle_effect/search.rs`, `oracle_quantity.rs`, `oracle_effect/mod.rs`, a test file, `confirmed-misparses.toml`).
- U2 projected player as effect subject, 28 cards ("that player <verb>" 17 + shuffle/pay 11), seams `subject_player_antecedent`
  (`oracle_effect/subject.rs`), `subject_player_reference` (`oracle_effect/mod.rs`), `relative_player_scope`
  (`oracle_ir/context.rs`). About 5 to 7 paths. Mixed verbs and scopes (ScopedPlayer vs TriggeringPlayer vs DefendingPlayer).
- Remainder: discard after reveal-and-choose 5, damage to the projected player 5, "that player controls" 2, owner 1.
- Largest unit clears 15 by count only: U2 28 but possibly not one unit; U1 exactly 15, zero margin, consumers differ.
  Paths are by reading, not measured (T2 of the phase-fit gate does not look like firing; T1 yes).
## Seams verified by name (exist at the base)
`parse_zone_suffix_nom`, `parse_zone_qual`, `ZoneQual::OtherPoss`, `resolve_pronoun_target` (sequencing rule 10636/10637),
`subject_player_antecedent`, `subject_player_reference`, `ControlClausePossessor` (`oracle_nom/enters_under.rs`: owner control
spellings already parse, not a gap), `ParseContext.relative_player_scope`. The pool's seam `oracle_nom/target.rs` is not where
the zone possessive lives; `oracle_target.rs` is.
## Not verified
All bucketing is heuristic. A marker proves a player reference exists, not that it is the right one; (a) cards may fail for
a second reason; the 18 owner-default moves assume engine behaviour not read; (c) sub-labels are by wording; K-labels
differ from bucket counts by 1 to 2. One parser probe per unit is recommended before cutting.
Rerun on a later baseline needs: new `out/coverage-data.json`, `out/card-data.json`, `out/BASE_SHA.txt`, the baseline
worktree toml, an unchanged R4 selector in `tools/pools.py`, then the four scripts and a re-read of the seam names.

DONE
