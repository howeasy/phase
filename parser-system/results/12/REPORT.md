# Report 12: reality check of the C5 pool (base 2e83200477, minto host, no cargo)

Did: reproduced C5's 112 single-gap cards (`tools/pools.py`, same selector as ticket 04), bucketed each by verb and argument
shape, read the seams in `/storage/projects/parser-m0/wt/baseline`. Commands (from project root, `python3 -I`):
`results/12/work/c5_clauses.py <out>` -> `bucket.py out/card-data.json c5_single.json bucket.json` -> `shapes.py bucket.json shapes.json`.
Re-ran all three from a clean state (outputs deleted first): same counts.

## Counts (single-gap cards; a = real verb/argument shape, b = frame already parsed, c = other entry, d = other)
| Verb | cards | a | b | c | d |
|---|---|---|---|---|---|
| create | 38 | 0 | 0 | 6 (copy-of, token-copy family) | 32 |
| spend | 20 | 20 | 0 | 0 | 0 |
| put | 19 | 18 | 0 | 0 | 1 |
| reveal | 16 | 11 | 0 | 4 (C7 until-loops) | 1 |
| draw | 19 | 2 | 0 | 6 (referent quantity, P3/Q) | 11 (compound, 2nd verb unparsed) |
(b) is 0 everywhere: every card still has an `unparsed_verb_arguments` node in `out/card-data.json`, unlike N1's 61.
Reveal/draw counts differ from the roadmap's 31/23 because those count all matched cards, not single-gap.

## Shapes
- **create (0 real)**: 19 are `create a <Name> token` where the name is not a display_name in `phase-ast/data/known-tokens.toml`
  (513 names); the seam `token.rs known_named_token_identity` returns None -> Unimplemented. That is a catalog-data gap,
  not a verb frame. Others: "N of those tokens" 3, choice-of-token 3, attached/copy/CDA 7, copy-of 6. No single shape over 7.
  (Tarmogoyf and Lotus ARE in the registry but still fail, cause not verified; likely ambiguity.)
- **spend (20)**: not a verb frame. 17 are "Spend this mana only ..." riders on a Mana effect (parse authority is
  `parse_mana_spend_restriction` in `oracle_effect/mana.rs`, not `imperative.rs`); about 14 distinct predicates (colour-count,
  watermark, "your commander", "you don't own", "no abilities", devoid, kicked, foretell/morph/disturb/Class level/Un-cost
  special actions, colourless-or-{C}). 3 are "Spend only <colour> mana on X" (Crypt Rats, Crimson Hellkite, Atalya): an
  authority exists (`parse_spend_only_on_x_clause`, `oracle_casting.rs`) but only as a line prefix; here mid-ability.
- **put (18)**: 5 shapes, largest 5 (counter-on); 3 "beneath the top X" (Time Out, Quarry Colossus, Underdark Rift); 3 "back in any order";
  3 reanimate-all "put there this turn"; 4 destination variants.
- **reveal (11)**: from outside the game 4, "that many from the top" 2, whole library/commanders 3, referent 2.

## Answer to the question
Largest real pool: **spend, 20 (17 on Mana + 3 on X)**. As one unit it clears 15 cards, but (1) its seam is `mana.rs`
plus the `ManaSpendRestriction` enum, so C5 as written (`imperative.rs` only) names the wrong file; (2) about 14 distinct wordings
exceeds the cap of ten changed shapes, so at most ~10 of them fit one phase (cards < 15 if cut to ten shapes, not counted).
put (largest shape 5), reveal (4), draw and create: none reaches 15 as one unit. Verdict: C5 as "one verb per phase" fails
the class floor for create, put, reveal, draw; the only candidate is a spend-restriction phase, which is a different entry.
Scope paths by reading for spend (grep of `ManaSpendRestriction`, no compiler): `oracle_effect/mana.rs`,
`phase-ast/src/types/ability.rs`, `engine/src/game/mana_payment.rs`, `mana_sources.rs`, `effects/mana.rs`, `mana_abilities.rs`,
`oracle_effect/sequence.rs`, `oracle_casting.rs`, `confirmed-misparses.toml`: about 9 if new variants are needed (gate T2 needs 13).
Churn last 14 days at base: mana.rs 5 commits, imperative.rs 15.

## Not verified
Bucketing is by clause regex and reading; no parser run, so "fails because of X" is not proven. Distinct-wording counts of
spend are by reading. Whether the 3 X-riders fail for routing reasons, why Tarmogoyf/Lotus tokens fail, and the census
confirmation rate (~82.6%) were not checked. Paths are not compiler-counted. In-flight PRs on mana.rs not checked (no network).
Rerun needs: `out/card-data.json`, `out/coverage-data.json`, `tools/pools.py`, baseline worktree, the three scripts.
Files: `results/12/work/{c5_clauses,bucket,shapes}.py`, `bucket.json`, `shapes.json`.

DONE
