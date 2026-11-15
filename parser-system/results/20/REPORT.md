# Ticket 20: reality check of the R3 pool (base 2e83200477; heuristic, no parser run, no build)
Did: adapted ticket 11's method. `work/r3_clauses.py` (R3 selector from `tools/pools.py`) -> 352 single-gap clauses (matches
the ticket); `bucket.py` (clause regexes + markers in the PARSED card of `out/card-data.json`) -> `final.py` (one bucket per
card, first rule wins). Rerun from project root: `python3 -I results/20/work/{r3_clauses,bucket,final}.py` (args in docstrings;
chain: r3_single.json -> bucket.json -> final.json). Ran once end to end, counts below are from that run.
## Buckets (352 cards, one each, heuristic)
- (a1) referent's characteristic really unbound/misbound: 51. 18 parsed with `ObjectScope::Source` where the referent is
  another object ("where X is its power" on a target 9, enchanted/equipped creature that dies 5, after an earlier instruction 4);
  8 quantity text unparsed ("that artifact's mana value", Joven and Chandler, Jace Mirror Mage); 25 no marker, mixed
  (deal-damage source/recipient, `Effect:unknown`, `Swallow:DynamicQty`).
- (a2) event/result amount ("that much/many") unbound: only 7 (Phyrexian Harvester, Lich-Knights' Conquest, the {TK} cards...).
- (a3) other referent quantity: 0.
- (b) quantity already bound in the parse: 87 = 58 referent scope marker (Demonstrative/CostPaidObject/EventSource/Target...),
  29 `EventContextAmount` present. Marker only: the gap is a census row or a second defect (ticket 16/17 rates: 6-14% wrong rows).
- (c) another entry's gap: 166: P-track conditions 45 (P3/P4), C5/clause-head verb frames 28, R4 player projection 21,
  R2 reflexive/tracked-set referent 20, trigger shape (N6a/P5) 20, static/replacement structure (X-track) 13, restricted
  target phrase (N3/N5) 12, A1/A2 perpetual 6, R1 "it deals damage equal to its power" 5, C1 coordination 4.
- (d) other: 41: 34 are a replacement amount-modifier family ("would ... instead", "that many plus one", "twice that many",
  "that much damage plus 1": Winding Constrictor, Leyline of Hope, Sulfuric Vapors, Doc Samson...) with no roadmap entry of
  its own (X4 is "instead" overrides, not amount arithmetic); 7 no quantity phrase (mana-value filters).
So the pool is mostly not R3: real (a) = 58 (16%); "that much/many" is 143 by wording but only 7 are amount gaps (34 are
replacement arithmetic, 29 bound, 12 target phrases, rest other entries).
## Units and the 15 bar
- Only candidate unit: **rebind of the pronoun/where-X referent** (a1, 18 cards). Existing reader: `rebind_anaphoric_object_scope`
  / `rebind_target_subject_object_scope` / `rebind_anaphoric_ref` (`oracle_effect/mod.rs`, doc comment says the "where X is its
  power" grammar is already normalised to `Source`), `parse_where_x_is`, `classify_possessive_referent` (`oracle_quantity.rs`).
  Three antecedent kinds (target subject 9, enchanted/equipped dies 5, post-instruction 4), so it clears 15 by count only.
  Some of the 18 may be correct (Sif's Spearmaster, Stalking Yeti: "this creature deals damage equal to its power" binds
  Source rightly), so 15 is not safe. By reading about 6 to 8 scope paths (`oracle_effect/mod.rs`, `subject.rs`, `lower.rs`,
  `oracle_trigger.rs` for enchanted/equipped, `oracle_static/shared.rs`, a test file, `confirmed-misparses.toml`); not measured.
- a2 unit: 7 cards, far below 15. Both reader mechanisms (`EventContextAmount` for "that much", `Demonstrative` scopes) already
  exist, so R3 as written ("extend scopes, no new source") is largely done; what remains is binding sites.
- Roadmap dependency: R3 needs R2; 20 of the pool are R2 cards. Not an independent phase at 15+.
- Recommendation (judgement left to the chief): do not charter R3 as is. The 34-card replacement amount-modifier family is the
  only class here above 15; it needs its own check (many may already parse, X-track) before any decision.
Not verified: all bucketing is regex plus parsed-card markers, no parser run; wrong_source and marker flags are heuristics; the 34
replacement family and the 25 a1 no-marker cards were read from clause text only, not against the parsed ability; (c) labels
are by handler and wording; scope paths by reading. Base moves: pools and counts are for 2e83200477 only.

DONE
