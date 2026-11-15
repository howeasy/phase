# Cut phase P3 (referent-state conditions as one machinery unit)

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

Cut the wave-1 phase **P3, one machinery unit** (anaphoric predicates on a referent through `TargetMatchesFilter` with an
existing or small new `FilterProp`: type, status, mana value, counters, P/T; 28 single-gap cards at the ceiling, 33 of 46 real
gaps land without R2 and R6, per `results/15/`) into a charter entry in the format of `charters/_TEMPLATE.md`, at base
`2e83200477`, on minto-3. Method: engine-planner Charter mode as written in
`/storage/projects/parser-m0/wt/baseline/.claude/skills/engine-planner/SKILL.md` and the charter-mode checklist in
`.../review-engine-plan/SKILL.md` (read the files; the skills are not loaded for you). Inputs: `results/15/REPORT.md` and
`results/15/work/bucket.json`, `docs/ROADMAP.md` entry P3, `results/04/pools.json`, ticket 07's findings, `GLOSSARY.md`,
`docs/adr/0001-*`.

Decide in the cut: which predicate kinds are in the one unit and which are deferred (each deferral naming a landing phase); whether
new `FilterProp` variants are needed (if so, in a scratch worktree on this host
`/storage/projects/parser-m0/wt/p3-scratch` created from the baseline commit, add the variant and let the compiler list every
site it breaks: `CARGO_TARGET_DIR=/storage/targets/parser-m0 CARGO_INCREMENTAL=0`, `nohup` and a log; no commit, no push);
whether it trips T1 AND T2 of the phase-fit gate.

Produce under `results/27/`: (1) `P3-entry.md` (every field of the template, scope as literal paths with no globs, architecture
decisions only, deferrals naming landing phases, `Needs on main`, `Sequence after`, no code-state assertions); (2) `premise-P3.md`
(the unit's card list at the base with count; rulings for a spread of 12 cards verbatim from
`/storage/projects/parser-m0/wt/baseline/data/mtgjson/AtomicCards.json`); (3) `cut-log.md` (seam verification by name,
sibling-path enumeration for every route a condition about a referent can be evaluated through, counted scope paths with the
compiler's list if a variant is added, phase-fit result, overlap with open PRs, time per step); (4) the distinct parse shapes the
unit changes, with a count, against the limit of ten. Do not write into `charters/`. List what you could not verify.

## Answer

Cut at base 2e83200477 by reading, no builds: one grammar-widening unit of 15 cards, 10 shapes, no new FilterProp, T1/T2 do not fire. Deferrals name R6, R2, P1b, P1a. Marginal: Curator's Ward's trigger envelope could drop it to 14. Files: `results/27/{P3-entry,premise-P3,cut-log,map-line,REPORT}.md`. Not verified: parser/runtime behaviour, compiler scope count, PR overlap, step times; AtomicCards.json missing so rulings came from `out/card-data.json`.
