# Ticket 19: reality check of the R2 pool (base 2e83200477; no parser run, no build)

Did: `work/r2_clauses.py` (copy of ticket 11's, entry R2, selector from `tools/pools.py`) -> 179 single-gap clauses;
`work/bucket.py` (clause rules, then the parsed card in `out/card-data.json`) -> `work/bucket.json`. Rerun from project root:
`python3 -I results/19/work/r2_clauses.py results/19/work/r2_single.json` then
`python3 -I results/19/work/bucket.py out/card-data.json results/19/work/r2_single.json results/19/work/bucket.json` (reran, same counts).

## Buckets (179 cards, one each, heuristic; script counts)
- (a) real referent-binding gap: 12 by script, about 9 after hand review: manifest dread then counters on "that creature" 2
  (Slimy Aquarium, Weight Room: consumer targets TriggeringSource), "return/exile that card" of the triggering card 3 (Angelic
  Renewal, Magnanimous Magistrate: SelfRef; Wight: LastCreated), delayed-trigger "it / that card" 2 (Kheru Lich Lord, Killer
  Instinct), reveal-until / "put that card ... the rest" 2 (Chaos Mutation, Venture Forth). Dark Tutor is (b) by hand; Aetherplasm
  and Unfinished Business belong to attach/blocking destinations (d). **Largest producer unit: 3 cards.**
- (b) already bound, census row only: 39 = 21 search-then-put ("put that card on top" 14, battlefield 4, hand/graveyard 3):
  `SearchLibrary` -> `PutAtLibraryPosition/ChangeZone` with target `Any`, the engine's "card you found" forward target
  (`engine/src/game/effects/put_on_top.rs`, comment CR 701.23b). Same parse as supported Vampiric/Worldly/Mystical Tutor, and 794
  supported cards parse SearchLibrary -> ChangeZone Any (Hand 426, Battlefield 320). Plus 18 whose last consumer targets
  ParentTarget or TrackedSet (marker only, not proven right).
- (c) another entry: X1a/X1b "would die / be put into graveyard, exile it instead" 39, R3 quantities 14 (+2 R4/R3), R1 self-referent
  16, P3/N4 conditions or same-name 7, A1/A2 perpetual 7.
- (d) other: cast/play permission on the referent 10 (adjacent to X1a, not a listed entry), cast permission/cost false hits 14
  (flash, spent mana), no rule 19 (mixed: Gomazoa, Silumgar's Scorn, Hypnox ...).
Selector false hits: the pool regex catches the "exile it instead" event referents that ticket 04 already named.

## Units and scope
No unit reaches 15; the pool as an R2 class is about 9 real cards, plus 39 census rows that need no parser change.
Scope by reading (not compiled), if the 9 were cut as one phase: parser `oracle_effect/assembly.rs` (`AssemblyEnv::resolve`),
`oracle_effect/mod.rs`, `oracle_effect/lower.rs`, `oracle_ir/context.rs`; engine publication side `game/zone_pipeline.rs`
(`publishing_chain_referent`), `game/effects/mod.rs` (`settle_forwarded_zone_result`, `resolve_chain_body`,
`drain_pending_change_zone_iteration`), `game/effects/manifest_dread.rs` for the manifest family; plus a test file and
`confirmed-misparses.toml`: about 9 to 10 paths.
Open PRs (ticket 07, not re-verified): any engine work in `zone_pipeline.rs` or `effects/mod.rs` must follow 10636, 10637,
10574 and 10540 (all four overlap those functions); the parser side overlaps none by function name. 

## Not verified
All bucketing is heuristic (clause regexes, last consuming effect of the parsed card); (b) ParentTarget/TrackedSet only means a
target is present, not right (hand-checked 8: Murmurs and Moonlight Bargain look right, Illuna and Experimental Lab not examined
at runtime). The 39 census rows were not run in the engine, so a tutor chain that is wrong at runtime would be wrong for the
supported cards too. The census is model-judged (about 82.6% confirmed). PR status was not re-checked (no network). Roadmap
R2 text says the engine must publish picks for producers that do not; I did not find which producers lack publication beyond the
sample.

DONE
