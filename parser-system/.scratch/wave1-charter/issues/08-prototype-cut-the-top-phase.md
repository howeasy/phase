# Prototype: cut the top wave-1 phase end to end

Type: prototype
Mode: HITL
Status: resolved
Blocked by: 05, 10
Label: wayfinder:prototype

## Question

Take the first phase chosen for wave 1 and cut it for real, at fresh main: verify its cited seams, count scope paths
(letting the compiler list the sites a new field or variant would break, on a fleet host), split it into units, write its
charter entry, and note how long each step took, what needed a model and what a script, and where the result was wrong
the first time. What does a cut cost and how reliable is the procedure?

## Note (2026-11-14)

The first phase chosen for wave 1 is N1 (exclusion qualifiers): cut that one. C5 mixes five verbs, so a later cut picks one verb.

## Worker instructions (chief, 2026-11-14)

This is a HITL prototype ticket: prepare the artifact and report; do NOT set `Status: resolved` (the user reacts to it
first). Leave `Status: claimed` and write `## Progress` instead.

Cut phase **N1** (exclusion qualifiers: "other than", "another", "not named", "non-X", "you don't control", "except") at
base `2e83200477`, on minto-1 only (it has the baseline coverage data and the upstream hub clone and worktree). Method:
follow `engine-planner` Charter mode as written in
`/storage/projects/parser-m0/wt/baseline/.claude/skills/engine-planner/SKILL.md` (read the file; the skill is not loaded
for you), and the charter-mode checklist in `.../review-engine-plan/SKILL.md`. Inputs: the roadmap entry in
`docs/ROADMAP.md`, N1's pool in `results/04/pools.json`, `charters/_TEMPLATE.md`, and the in-flight PR findings in
`.scratch/wave1-charter/issues/07-*.md` (10752 and 10477 and 10740 touch the same file).

Produce under `results/08/`:
1. `N1-entry.md`: N1's phase entry in the template's format (all fields, scope as literal paths with no globs).
2. `premise-N1.md`: the premise record: the selector's card list for N1 at the base commit (names only, with count), and
   the official rulings for a spread of 12 of them from `/storage/projects/parser-m0/wt/baseline/data/mtgjson/AtomicCards.json`
   (rulings quoted verbatim, with card name and date).
3. `cut-log.md`: for each step (seam verification, scope-path count, unit split, sibling-path enumeration, dependency and
   file-overlap check against open PRs 10752/10740/10477, writing the entry) the wall-clock time taken, what needed
   reading code versus a script, and where the first attempt was wrong and how you found out.
4. The unit count under the phase-fit rule (units and counted scope paths) and whether N1 trips T1 AND T2; if it is more
   than one unit, name the units.
No cargo or builds on a cut unless a new field or variant is proposed: then add it in a scratch worktree
(`/storage/projects/parser-m0/wt/n1-scratch`, create from the baseline commit) and let the compiler list the broken sites,
and say so in the log.

## Progress

Prototype cut of N1 done 2026-11-14 at base 2e83200477 (HITL, left claimed for the user's reaction). Artifacts in
`results/08/`: `N1-entry.md`, `premise-N1.md`, `cut-log.md`, `REPORT.md`. Finding: N1 as chartered is four units over four
consumers, each under 15 single-gap cards; 61 of 162 pool cards already carry the exclusion in their parse. T1 true, T2
false. Open: the user's choice among keeping the narrow entry, picking another first phase, or widening N1. Not verified:
causation (no parser run), counted paths (no compiler), PR overlap (no network).

## Answer (chief, 2026-11-14)

The user reacted to the prototype cut of N1 (`results/08/`) on 2026-11-14 by choosing to reality-check all pools before
choosing wave 1. What a cut costs: about three to four minutes of tool time for a worker on a fleet host, mostly reading
the seam and bucketing the pool; scripts do the pool, clause extraction, bucketing once the rules are written, and the
premise record; a model is needed for the bucket rules, reading the seam and deciding the units. Reliable: whether a seam
exists and what the parsed card shows. Not reliable without a parser run: whether a clause fails because of its
qualifier. The result that matters: as chartered in the roadmap N1 is four units each under 15 single-gap cards, and 61 of
its 162 pool cards already carried the exclusion in their parse, so raw pools overstate what a phase can unlock. The
recommendation to add one parser probe per unit on a fleet host is adopted for the damage-event replacement cut.
