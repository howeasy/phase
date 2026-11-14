# Compute a pool for every roadmap entry at fresh main

Type: task
Mode: AFK
Status: resolved
Blocked by: 02
Label: wayfinder:task

## Question

Run a selector for each entry in `docs/ROADMAP.md` against the fresh baseline (`out/coverage-data.json`, base commit in
`out/BASE_SHA.txt`) and record, per entry: cards matched, single-gap cards, the distinct wordings among the matched
clauses, and the churn of its seam files (14 days, using `tools/churn.py` on the hub clone). Entries whose single-gap
pool is under 15 are marked as below threshold. Entries that are behaviour-preserving (N7a, N7b, C3, C6b, Q4) are marked
as having no pool.

Selectors are written by the worker from the coverage data's gap handlers, `source_text`, diagnoses and the
confirmed-misparse clauses in `phase-ast/data/confirmed-misparses.toml` (read from the baseline worktree); the Qwen
corpus selectors are too broad to define a pool and are not a dependency. For each entry, read eight matched clauses
spread across the pool by hand and record the precision seen (for example 6 of 8) and what the false hits were, then
tighten the selector once and re-measure. Write `results/04/pools.md` (one table, one row per entry, with the base
commit at the top) and `results/04/pools.json` (card lists per entry), plus `tools/pools.py` so the run can be repeated
on any later baseline. Numbers are candidate pools with the precision beside them, not forecasts.

## Answer

Done at base 2e83200477 (`out/BASE_SHA.txt`; hub clone HEAD is the same commit; baseline worktree `confirmed-misparses.toml`: 2,998 rows).

- `tools/pools.py` (repeatable on any later baseline; usage in its docstring) holds one selector per roadmap entry over the
  gap clauses: the gap's `source_text`, or, for `Misparse:<class>` gaps (which carry no text), the matching row's clauses from
  `confirmed-misparses.toml`. Run twice from clean, outputs byte-identical.
- `results/04/pools.md` is the one table (47 entries: 30 candidate, 11 below threshold, 6 no pool: M0, N7a, N7b, C3, C6b, Q4);
  `results/04/pools.json` has card lists per entry; `results/04/precision.json` has the hand-judged precision and false hits;
  `results/04/pools_first_selector.{md,py}` keep the first selector's numbers for provenance.
- Precision (8 clauses spread across each pool, read by hand; class membership only): every selector was read once, tightened
  once and re-measured. Two (N6b, C2) needed a second tightening because the first fix was still wrong; reported in
  `precision.json`. Final precision runs from 4/8 (N1, C6a) to 8/8; R1 is the weakest (1/8 verified, 3/8 plausible) and R6 had
  no clear in-class clause (0/6).
- Single-gap candidates at the base (union over the 30 candidate entries: 2,165 distinct cards; the per-entry sum is 2,736, so
  entries overlap heavily). Below threshold: R5 4, R6 6, C2 2, C4b 2, P1b 5, P2 4, Q2a 1, Q2b 5, Q2c 4, X2 4, A1 11.
- Several pools are narrow in wording although large in cards: X1a 19 cards / 10 wordings, X1b 17 / 8 (mostly one sentence),
  P5 52 / 22, N6d 22 / 14. These are the cheapest shapes under the ten-shape bar; large pools (R3, P1a, R2) are not.
- Churn of seam files (14 days, `tools/churn.py` on the hub clone) is per entry in the table; R2 46, C2 33, R1 31, R3 31, A1 29.
- Not verified: precision is one reader's judgement of class membership, not whether fixing the class supports the card;
  overlap between entries is not removed; P1a-P1c are not separable by evaluation envelope from clause text (P1a is the whole
  ability-envelope condition family); R1, C6a, A2 cannot be separated from neighbouring entries by text alone; the selectors
  are regexes, so a later baseline can drift their precision and the eight-clause read should be redone.

## Chief check (2026-11-14)

Re-checked on minto-1 against out/coverage-data.json at base 2e83200477: unsupported 6,937, single-gap 6,204, and the
union of single-gap cards over the 30 candidate entries is 2,165 (sum 2,736), as the worker reported. Independent read of
eight random single-gap clauses (the chief's own seed) in three pools: N1 about 6 to 7 of 8 in class (the worker's final
precision was a stricter 4 of 8); X1a 8 of 8; R3 about 5 of 8, and several of those are "that much / that many" event
amounts, a different mechanism from a referent's characteristic ("that card's mana value"), so the R3 pool of 352 is
likely inflated for the referent class and needs splitting at its cut. P1a (429) is a whole condition family, not a
phase. Pools are indicative only, with the precision beside them; they are re-measured at each phase's start.
