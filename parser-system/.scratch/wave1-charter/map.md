# Wave-1 charter for the parser-system programme

Label: wayfinder:map

## Destination

A **reviewed charter for wave 1**: up to six phases from `docs/ROADMAP.md`, chosen by measured single-gap cards unlocked
at fresh `main` (minimum 15 each; ties broken by calmer seam files), each cut to one unit with literal scope paths,
dependencies and a deferral list, sequenced under a cap of two phase PRs open upstream at once, with a witness-per-shape
evidence bar (at most ten changed parse shapes per phase), that has passed charter-mode review. The map ends there.
Executing the phases is outside it.

## Notes

Domain: raising the number of supported cards in `phase-rs/phase` through system-level parser and engine changes.
Read `GLOSSARY.md`, `CLAUDE.md` and `docs/ROADMAP.md` first.

Skills to consult: `engine-planner` (charter mode), `review-engine-plan` (charter mode), `oracle-parser`,
`engine-implementer` (the phase-fit gate), `card-test`.

Settled while charting (the user's answers, 2026-11-14):

- Success is total supported cards across all formats; per-format counts are context only.
- Wave 1 is up to six phases. No design proposal to the maintainer is part of this map.
- At most two phase PRs open upstream at once.
- Selection rule: single-gap cards unlocked at fresh main (minimum 15), highest first; ties broken by fewer commits to
  the seam files in the last 14 days.
- Phases touching `resolve_pronoun_target` or `parse_type_phrase_folding` may be in wave 1 but are sequenced after the
  user's open PRs 10636 and 10637.
- Evidence bar per phase: a runtime witness per distinct changed parse shape plus the exact card list matching the
  hosted receipt, at most ten changed shapes per phase.

Standing preferences: builds and tests only on minto hosts (`/storage/projects/parser-m0`, one worktree per phase
under `wt/`), never on the PC. Perishable work (pools, line numbers, file counts, cuts) is done just in time. Local Qwen
peers do text and rules facts only; verify their output. Never push, comment on GitHub or edit a PR without the user's
say-so. Tickets with the type `task` earn their place only by unblocking a decision.

## Decisions so far

<!-- one line per resolved ticket: gist and link -->

- [Judge the Qwen corpus output and adopt what holds](issues/03-judge-qwen-corpus-output.md): adopted into `corpus/`; 412 of 420 blind cross-validation labels agree (98%), no fabricated fact; use inventories, rule texts, rulings, tags; corpus selectors do not define pools.
- [Prototype: cut the top wave-1 phase end to end](issues/08-prototype-cut-the-top-phase.md): a cut costs about three to four minutes of worker tool time; N1 as chartered is four units each under 15 and 61 of its 162 pool cards already parsed, so raw pools overstate what a phase unlocks.
- [Re-choose wave 1 from the checked pools](issues/18-rechoose-wave-1.md): user chose on 2026-11-14 three parser phases (R4 projected-player unit 28, P3 machinery unit 28, damage-event replacements about 21 after a parser probe) as file-disjoint pairs, plus a worker-run census-release track; the signature shortcut for releasing rows does not beat chance.
- [Fresh coverage baseline at current main](issues/01-fresh-coverage-baseline.md): done at base 2e83200477: 36,287 cards, 6,937 unsupported (same total as 2026-11-10), 6,204 single-gap; outputs on minto-1 under `/storage/projects/parser-m0/out/`.
- [Charter format, review loop and sequencing under the cap of two](issues/09-charter-format-and-review-loop.md): one charter file plus an addenda file per phase; Sol certifies (only corrections left, three rounds at most); queue with a window of two and a file-disjoint rule; upstream's addenda and re-charter rules plus a drift check at each phase start. Each phase runs as an ordinary single-phase run, not an upstream chartered run.
- [How a phase's newly supported cards are attributed and receipted](issues/06-attributing-and-receipting-supported-cards.md): the hosted comment never lists newly supported cards; the local run is the receipt (base and head, pinned inputs); "corrected but unsupported" must be assembled; no tool separates overlapping phases.
- [In-flight PRs that touch the same seams](issues/07-in-flight-prs-on-the-same-seams.md): R1 is not blocked by 10636/10637 (neither edits its functions); N7a/N7b must follow 10637 and 10477; N1 to N3 collide with three community PRs; R2/R6 overlap four engine PRs.
- [Deterministic census toolkit (two scripts)](issues/02-deterministic-census-toolkit.md): `fix_order.py` and `churn.py` verified at base 2e83200477, one defect fixed in each (name-keyed collapse of 5 entries; silent git failure), usage tests in `tools/tests/`, outputs in `results/02/`.
- [Pool for every roadmap entry](issues/04-pool-for-every-roadmap-entry.md): at base 2e83200477, 47 entries: 30 candidates (union 2,165 single-gap cards, entries overlap), 11 below 15, 6 no pool; precision by hand 4/8 to 8/8, R1 weakest; `tools/pools.py`, `results/04/pools.md`.
- [Charter and addenda templates](issues/10-charter-and-addenda-templates.md): `charters/_TEMPLATE.md` and `charters/_ADDENDA-TEMPLATE.md` written to ticket 09's format, with rules R1-R8 (R8, the premise record, added by the chief after comparing with upstream's charter-mode checklist).
- [Choose the six wave-1 phases](issues/05-choose-the-six-wave-1-phases.md): chosen by the user on 2026-11-14: N1, R4, C5, N4, Q3, P3, queued as three file-disjoint pairs (N1+C5, R4+Q3, N4+P3); R2, R3, N2, N6c, R1 and P1a left to later waves with reasons recorded; the first cut is N1.
- [Reality check of the R4 pool](issues/11-reality-check-pool-r4.md): at base 2e83200477 of 145 single-gap cards 56 are real R4 gaps (15 possessed-zone owner binding at `ZoneQual::OtherPoss`, 41 projected-player-as-subject), 43 already present or owner-default, 44 belong to other seams; largest unit clears 15 only by count and mixed verbs, heuristic, no parser run.
- [Reality check of C5's pool](issues/12-reality-check-pool-c5.md): at base 2e83200477 the 112 cards are create 38 (0 real; 19 are named tokens absent from the token catalog), spend 20 (a mana-spend-rider family in mana.rs, ~14 wordings, over the ten-shape cap), put 19 (largest shape 5), reveal 16, draw 19; no verb clears 15 as one verb-frame unit; none already parsed.
- [Reality check of the N4 pool](issues/13-reality-check-pool-n4.md): at base 2e83200477 of 94 pool cards 45 are real "with" gaps, 17 already parse, 27 belong to P/C4a/C5/N2/N1; largest unit is same-name at 9 (16 only as a mixed cut, ~9 paths); filter.rs already reads most qualifiers, failures sit in consumers, so N4 clears 15 only as a mixed cut.
- [Reality check of Q3's pool](issues/14-reality-check-pool-q3.md): at base 2e83200477 of 87 single-gap cards only 4 are verified binding-site gaps and 8 are census-only; 28 are parser-diagnosed operand misses and 47 cannot be split without a parser probe; no single unit reaches 15 (largest family 17, four shapes), so Q3 is not chartered as a 15+ unit until the probe is run.
- [Reality-check the pool of P3](issues/15-reality-check-pool-p3.md): at base 2e83200477 the 80-card pool is 46 real referent-condition gaps (type 13, status 14, mana value 8, chosen name 6, P/T and counters 4, colour 1), 7 already parsed, 14 other entries (X1a 5, P5 5, P1a 4), 13 other; no single unit clears 15 (largest 14), 33 of the 46 avoid R2/R6; a combined anaphoric-predicate unit would reach at most 28 and is a chart decision.
- [Census row audit, reader A](issues/16-census-row-audit-a.md): of a blind 100-row sample, 14 rows are wrong because the cited clause already parses (Wilson 95%: 8.5% to 22.1%), 79 are real gaps, 7 unsure; labels in `results/16/`.
- [Census row audit, reader B](issues/17-census-row-audit-b.md): blind sample of 100 rows at base 2e83200477: 71 PARSE-WRONG, 6 PARSE-RIGHT (6%, Wilson 95% 2.8-12.5%), 23 UNSURE; census rows are mostly valid, so phases that flip single-gap cards must fix the clause, not just delete the row; `results/17/labels.json`.
- [Reality check of R2's pool](issues/19-reality-check-pool-r2.md): at base 2e83200477 of 179 single-gap cards only about 9 are real referent-binding gaps (largest producer unit 3), 39 are census rows already bound (21 search-then-put use the engine's `Any` forward target, same parse as supported tutors), 85 belong to X1a/X1b, R3, R1, P3, A1/A2 or cast permissions; R2 cannot clear 15 as a card-facing phase, and engine work would follow 10636, 10637, 10574 and 10540.
- [Reality check of the R3 pool](issues/20-reality-check-pool-r3.md): at base 2e83200477 of 352 single-gap cards 51 are real referent-characteristic gaps (18 pronoun/where-X bound to Source) and 7 event-amount gaps; 87 already bound, 166 belong to other entries (P-track 45, C5 28, R4 21, R2 20), 34 are a replacement amount-modifier family with no roadmap entry; only unit is the 18-card rebind (mixed, clears 15 by count only); heuristic, no parser run.
- [Reality check of the N2 pool](issues/21-reality-check-pool-n2.md): at base 2e83200477 of 118 single-gap cards 25 are real zone/source qualifier gaps, 35 already parsed, 28 belong to C4a/P/C5, 30 other (16 are per-type pick counts, not zone); largest unit 6 (put-there-this-turn, exiled-with), so N2 clears 15 only as a five-kind mix; heuristic, no parser run.
- [Reality check of the N6c pool](issues/22-reality-check-pool-n6c.md): at base 2e83200477 of 104 unique pool cards 44 are real static affected-set or restriction-source gaps (cost modification 11, continuous 8, targeting 7, keyword grant 6, mana-spend 5), 17 already parse, 11 belong to N2/N6a/Q1/X1a, 32 other; 16 of the 44 need N3/N5/N4/N1, 21 need none, 7 are source qualifiers (N2/P2); no unit reaches 15 (largest 11), targeting needs an engine variant payload.
- [Census pilot runtime tests](issues/23-census-pilot-runtime-tests.md): at base 2e83200477 all four rows both readers called parse-right (arm with aether, entangler, lost days, ral, crackling wit) behave as their Oracle text says in 6 passing runtime tests; so those census rows are false positives; `results/23/`.
- [Census release by parse signature](issues/24-census-release-by-signature.md): at base 2e83200477 only 250 of 2,998 rows (all single-gap, 143 groups, top 10 = 67 cards) share a parse signature with 3+ supported cards; 20-row precision 3 RIGHT / 14 WRONG / 3 UNSURE (15%, Wilson 5-36%), no better than the 6-14% base rate because signatures cannot see dropped qualifiers; `tools/census_signatures.py`, `results/24/`.
- [Replacement amount-modifier family](issues/25-replacement-amount-modifier-family.md): at base 2e83200477 the selector finds 80 unsupported cards (70 single-gap); arithmetic already exists in `QuantityModification`/`DamageModification`; 42 real gaps (mostly dropped qualifiers or unparsed damage replacements), 13 already parse right (census rows), 13 gap elsewhere; only candidate is a mixed 21-card damage-event unit, no single-kind 15+ unit; by reading, no parser run; `tools/amount_modifier_pool.py`, `results/25/`.
- [Cut phase R4 (projected-player unit)](issues/26-cut-phase-r4-projected-player.md): cut by reading at base 2e83200477: 23 of the 28 cards in 10 shapes (at the evidence-bar limit), 12 scope paths, five shapes deferred to a new phase R4b; PR overlap and parser behaviour not verified; `results/26/`.
- [Cut phase P3](issues/27-cut-phase-p3-referent-conditions.md): at base 2e83200477 P3 cuts to one grammar-widening unit of 15 cards (exactly the floor, 10 shapes, no new FilterProp, T1/T2 do not fire, by reading); chosen-name and picked/moved referents deferred to R6/R2, source-referent and trigger P/T to P1b, counters to P1a; Curator's Ward (trigger envelope) is the weak card, so the unit can drop to 14; `results/27/`.
- [Probe and cut of the damage-event replacements](issues/28-probe-and-cut-damage-event-replacements.md): at base 2e83200477 a parser probe of 34 cards finds 24 real damage-event gaps (qualifier drops and unparsed "instead, that many" forms; Force Bubble and Nefarious Lich parse right); cut DE1 is 17 cards in 10 AST shapes with 8-10 scope paths (7 deferred to DE2), clearing 15 by 2 and only under the AST reading of "shape"; `results/28/`.

## Not yet specified

- Running the review of the assembled charter, and how many rounds. Graduates once the three cuts (tickets 26 to 28) exist
  and are written into `charters/wave-1.md`.
- How the census-release track's batches enter upstream (which PR shape the maintainer accepts for releasing rows).
  Graduates once the audit has produced a first verified batch (ticket 31).

## Out of scope

- Executing any phase (implementation, PRs, address-review rounds): they run through phase's own pipeline.
- Charters for waves 2 and later, and anything needing the maintainer's agreement (nested sub-clause identity).
- The cost-grammar, Alchemy and long-tail clause-head tracks.
- A design proposal to the maintainer (ruled out by the user).
- Weighting the ranking by format.
