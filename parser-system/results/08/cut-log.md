# Cut log: N1 at base 2e83200477 (minto-1, baseline worktree, no cargo)

Clock: `date +%s` stamps taken at claim, and later at the start of the seam, unit and overlap steps. Stamps were set late
for some steps, so durations are lower bounds (total claim to last stamp: about 200 s of stamped time; model reading and
writing time between tool calls is not captured). Not verified beyond that.

| Step | Time (stamped) | Model or script | Notes |
|---|---|---|---|
| Read procedure, ticket, skills, pool format | ~23 s | model reading | |
| Seam verification | ~72 s | model read code + grep | see below |
| Scope-path count and unit split | ~95 s stamped, most of the work | scripts for sorting, model for reading code and parsed cards | `work/*.py` |
| Sibling enumeration | inside the step above | `work/bucket.py` | deterministic once the rules are written |
| Dependency and overlap check (10752, 10740, 10477) | ~10 s | none possible | no PR refs in the hub clone, no network allowed, `research/07-in-flight-prs.md` is not on this host: only ticket 07's summary used, NOT re-verified |
| Writing entry, premise, report | rest | model; `work/premise.py` for the premise record | |

## Seam verification (code read at the baseline)
- `oracle_nom/filter.rs:48` `parse_not_named_suffix`: exists (roadmap cites 48-60). It is called from
  `oracle_nom/condition.rs` and a private duplicate in `oracle_effect/search.rs:2132`; `oracle_target.rs` has no "not named"
  text at all, so the infallible reader never reads it.
- "other than" is NOT in `oracle_nom/`: the authority is `parse_other_than_exclusion` in `oracle_target.rs` (self-reference,
  granter, attached host only). The roadmap's "extends existing combinators (filter.rs:48-60)" covers only "not named".
- `oracle_nom/target.rs:43` is stale for the strict reader (`parse_type_phrase` is at line 54); `oracle_target.rs:2835` for
  `parse_type_phrase_folding` is correct. Roadmap line numbers have aged: names matter, numbers do not.
- "non-X" and "another" are already read by the strict reader (`parse_non_prefix`) and by the folding reader (`other `/`another `
  branch). Enchant-line grammar lives in `oracle_nom/enchant.rs` and `oracle.rs`, not in either reader.

## Pool reality (scripts in `work/`, run with `python3 -I`; all inputs at the base)
`n1_clauses.py` (162 single-gap clauses) -> `classify.py` (exclusion shape; does the PARSED card in
`wt/baseline/client/public/card-data.json` carry a structural marker: `Another`, `Non`, `NotColor`, `Named`, controller
`Opponent`) -> `unimpl.py` -> `blocker.py` (heuristic) -> `bucket.py` (first matching rule, one bucket per card):

| Bucket | Cards | Meaning |
|---|---|---|
| Z already in parse | 61 | the exclusion is in the parsed filter (Counterflux, Shield Broker, Hunter's Ambush): the gap is the census row, not this seam |
| A choose / from-among / reveal-until frame | 27 | verb frame (C5, Q-track), not the qualifier |
| Y other unimplemented verb frame | 20 | same |
| F unparsed condition envelope | 12 | condition grammar (P-track) |
| X residual type-phrase exclusion | 12 | non-subtype recipients, protection sources, mixed |
| H "other than <noun>" | 8 | |
| B "from anywhere other than your hand" | 6 | cast-origin, not a type phrase |
| D "attach ... to another" | 5 | attach destination |
| C "creature type other than Wall" | 4 | choice domain (N6d) |
| E Enchant line with non-X or "you don't control" | 4 | verified: Armor of Thorns, Suppression Bonds, Seatower Imprisonment, Become the Pilot have NO Enchant keyword in the parsed data, Pacifism does |
| G "not named" | 3 | Clever Conjurer, Dutiful Replicator, Staff of Eden |

## Units under the phase-fit rule
Real exclusion-in-type-phrase gaps are buckets G, H, X, E (27 cards at most, over four consumers): units are
(1) not-named routing (G), (2) other-than noun list (H), (3) non-subtype and non-colour recipients and sources (X, N6b/N6d
territory), (4) Enchant-line exclusions (E). Each is under 15 single-gap cards; the largest is X at 12, which is itself
mixed. T1 (>= 2 units): YES for N1 as the roadmap states it, four units. T2 (>= 13 counted scope paths): NO. Expected
paths, by reading, with no new variant (`Not`, `Named` and `TypeFilter::Non` already exist, so no scratch worktree and no
compiler listing were needed): `oracle_target.rs`, `oracle_nom/filter.rs`, `oracle_nom/enchant.rs`, `oracle.rs`,
`oracle_trigger.rs`, `oracle_nom/prevention.rs`, `confirmed-misparses.toml`: about 7. The gate needs T1 AND T2, so it does
not fire; the 15-card class floor is the thing N1 fails. Counted paths were not measured by a compiler (not verified).

## Where the first attempt was wrong
1. Took the pool of 162 as 162 gaps. Reading parsed output for Counterflux and Shield Broker showed the exclusion already
   present; `classify.py` then put 61 cards (Z) in that state. The census header says rows are model-judged, about 82.6%
   confirmed, so some of them may be right for another reason: not verified.
2. Read "unimplemented clause contains 'nonland'" as an exclusion failure (46 of 48). The cause is the verb frame
   (`choose`, `reveal until`, `gain control`), found by bucketing on the verb. Causation is still a heuristic: only a parser run
   would prove it, and none was run.
3. The roadmap places "other than" in `oracle_nom/filter.rs`; it is in `oracle_target.rs`. Found by grep.
4. `blocker.py` crashed on the first run (supported cards carry no `oracle_text` in coverage-data.json); fixed by joining
   card-data.json.
5. The `blocker.py` phrase-support count (supported cards using the same phrase) is too noisy to use; its output is kept
   in `work/blocker.json` but nothing here rests on it.

## What a cut costs, and how reliable
About 200 stamped seconds of tool time and a dozen reads; the real cost is judgement: which bucket a clause belongs to.
Script-able: pool, clause extraction, bucketing once rules exist, premise record. Needs a model: the bucket rules, reading
the seam, deciding units. Reliable: seam existence and parsed-output evidence. Not reliable without a parser run: whether a
clause fails because of its qualifier. Recommend the next cut includes one parser probe on a fleet host per unit.
