# Report 14: reality check of the Q3 pool (base 2e83200477, measured on minto host, no builds)

**What I did.** Re-cut the 87 Q3 single-gap cards (`results/04/pools.json`, selector in `tools/pools.py`), then adapted the
ticket-08 method: read each card's parsed form in `out/card-data.json` and its gap record in `out/coverage-data.json`,
and bucketed by operand text and parse evidence. **No parser run, no compiler**; every bucket is a heuristic.

**Commands** (project root, all `python3 -I`): `results/14/work/q3_clauses.py results/14/work/q3_single.json` (87);
`classify.py` -> `operand_support.py` -> `buckets.py`. Outputs: `work/{q3_single,classify,operand_support,buckets}.json`.

**Counts (87 cards).** The handler mix alone says most are not binding problems: 47 `where_x_binding`, 28
`unparsed_quantity`, 12 `Misparse:wrong_count` (census rows).
| Bucket | Cards | Evidence |
|---|---|---|
| (b) X bound in the parse, census row only | 8 | no Unimplemented/`Fixed 0`/`Variable X` left (Hurska, Beifong, Avenger, Serra's Hymn, Ellie and Alan...). Three bind suspiciously (Catacomb Dragon scope `Source`; Lobelia, Entrapment `CostPaidObject`): possibly wrong object, not checked |
| (a-site) binding lost at the verb site | 4 | "Remove X counters" keeps `count: Fixed 0` (Thornmantle Striker, Cemetery Desecrator); `Variable X` survives lowering (Gnostro, Lifestream's Blessing). This is Q3's own "none survives unresolved", only 4 cards |
| (c) operand the parser itself says is unparsed | 28 | `unparsed_quantity` diagnosis carries `operand`; quantity vocabulary, not binding |
| (a or c) `where_x_binding` Unimplemented | 47 | cannot be told apart without a parser run: the tail is dropped whether the operand is unknown or its binding fails. Only 2 operands (Fall of Cair Andros, Overclocked Electromancer, "that excess damage") occur verbatim in supported cards, which points at binding there |
| (d) other | 0 assigned; 3 "chosen at random" (Murgish Cemetery, Hapato's Might, Flametongue Kavu Avatar) are a random-number concept, not either |

**Families by what X refers to** (75 non-(b) cards plus a-site; `work/buckets.py`): earlier-effect object or set
("this way", exiled, sacrificed, results) 17; damage/life amounts 12; static-count vocabulary 11; turn history 10; "that
creature/commander/players" 7; cast-time snapshot 5; "same name as that spell" 4; "has mutated" 4; random 3; commander tax 2;
doors 2; "has resolved"/"cast from command zone" 2. Sub-shapes of the largest: object stat 8 (Flesh, Keldon Battlewagon,
Foul Renewal...), aggregate over a tracked set 5, dice results 3, damage by tracked creatures 1.

**Units and the 15 floor.** No single coherent unit reaches 15: damage/life amounts about 9, object stat 8, others fewer.
Only a whole family ("tracked this way", 17) clears 15, and it is four reader shapes (under the evidence bar's ten-shape
limit, but not one unit). Whether to charter a family-wide phase is a user judgement: **I would not**, because for 47
cards it is unknown whether binding or vocabulary is the gap. Vocabulary pieces (mutated, Attractions visited, doors,
commander tax, same-name-as-that-spell) belong with the quantity entries (Q1 to Q4), not the binding authority.

**Seams verified by name** (baseline `wt/baseline`, `crates/phase-parser/src/parser/`): `oracle_effect/lower.rs`
`parse_where_x_quantity_expression` (line 12108; roadmap cites 12054-12108, still right), `parse_where_x_quantity_with_owner`,
`WhereXBinding::resolve_quantity`, `strip_trailing_where_x` (11723), `apply_where_x_expression` (11868), `compute_sentence_where_x`
(11634). Gap emitters: the def-level totality guard (doc in `lower.rs` ~13926 `parse_empower_jace`) and
`oracle_effect/mod.rs:7039` (earthbend). Also `oracle_quantity.rs`, `oracle_nom/quantity.rs`, `engine/src/game/quantity.rs`,
`confirmed-misparses.toml` exist. Churn: 11 commits to `lower.rs` since 2026-10-31 (matches pools).
**Expected scope paths by reading, a-site only:** `lower.rs`, `imperative.rs`, `oracle_effect/mod.rs`, `oracle_quantity.rs`,
`oracle_nom/quantity.rs`, `confirmed-misparses.toml`: about 6; not counted by a compiler. The `QuantityRef` definition file was not located.

**Rerun needs.** A fleet-host probe: parse the 75 where-X tails with `parse_where_x_quantity_expression` standalone (per
unit, as ticket 08 recommended); a recognised tail means binding is the gap, an unrecognised one means vocabulary. That one
probe turns the 47 into (a) or (c).

**Not verified.** All bucket assignments (regex on operand text, no parser run); the 8 (b) rows may still be wrong
(census is model-judged); operand-in-supported-cards test is exact-string only; PR overlap (no network); the three odd
(b) bindings.

DONE
