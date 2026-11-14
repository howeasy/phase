# Compute a pool for every roadmap entry at fresh main

Type: task
Mode: AFK
Status: claimed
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
