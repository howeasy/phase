# Parser probe and cut of the damage-event replacement unit

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

The wave-1 phase **damage-event replacements** (replacement effects on damage with amount arithmetic or a replaced amount:
Ghosts of the Innocent, and the damage cards of `results/25/work/bucket.json`; about 21 single-gap cards, mixed kinds,
unmeasured) needs a parser probe before it can be cut, because ticket 25's buckets are heuristic. On minto-4, build the card
text parser at the baseline commit in a new worktree `/storage/projects/parser-m0/wt/probe` (created from the commit in
`out/BASE_SHA.txt`; `CARGO_TARGET_DIR=/storage/targets/parser-m0`, `CARGO_INCREMENTAL=0`, `PATH=$HOME/.local/bin:$HOME/.cargo/bin:$PATH`;
`nohup` and a log; the cargo wrapper may queue; no commit, no push, do not touch other worktrees or the fleet lanes). Use the
repo's own tools (see `.claude/skills/parser-velocity/SKILL.md` and `.claude/skills/project-reference/SKILL.md` in that worktree:
`oracle-gen --filter`, `cargo parser-gaps` or the coverage report) to parse exactly the cards of the damage-event unit and
compare each parse with its Oracle text. Report per card whether the parse is right, wrong (naming the element) or unparsed;
the probe replaces ticket 25's heuristic buckets for these cards.

Then cut the unit into a charter entry in the format of `charters/_TEMPLATE.md`: engine-planner Charter mode as written in
`/storage/projects/parser-m0/wt/baseline/.claude/skills/engine-planner/SKILL.md`, and the charter-mode checklist in
`.../review-engine-plan/SKILL.md` (read the files). Produce under `results/28/`: `probe.md` (per-card result and the commands),
`damage-event-entry.md` (every field of the template; scope as literal paths with no globs; architecture decisions only;
deferrals naming landing phases; `Needs on main`; `Sequence after`; no code-state assertions), `premise-damage-event.md` (card
list at the base with count, and 12 rulings verbatim from the AtomicCards file at
`/storage/projects/parser-m0/wt/baseline/data/mtgjson/AtomicCards.json`), `cut-log.md` (seams by name, sibling paths for every
route a damage replacement can take: stack, state-based, combat, prevention interplay and save/restore; counted scope paths; the
phase-fit result; the distinct parse shapes with a count against the limit of ten; open-PR overlap; time per step). If the probe
shows the unit has fewer than 15 real single-gap cards, say so plainly and recommend what to do. Do not write into `charters/`.
Stop after 120 minutes of wall time whatever the state. List what you could not verify.

## Answer

Probed 34 candidate cards with `oracle-gen --filter` built at base 2e83200477 in `/storage/projects/parser-m0/wt/probe` (minto-4) and compared each
parse with its Oracle text (`results/28/probe.md`). 24 have a real damage-event gap (wrong or unparsed), 2 parse right (Force Bubble, Nefarious Lich: census
rows, same AST shape as supported Delaying Shield), 3 have the gap in another clause, 5 have two defects or another class. The unit cut (`damage-event-entry.md`,
provisional id DE1) is 17 cards in 10 AST parse shapes (7 real cards deferred to DE2); 8 to 10 counted scope paths, so the phase-fit gate does not fire.
Caveats: 17 clears the 15 floor by 2 with no slack (14 without Jeska, Lightning, Overblaze, the likeliest to hide a second defect), and it needs the AST
reading of "shape"; read as clause wordings the cut is about 15 shapes and below 15 cards. Files: `results/28/{probe,damage-event-entry,premise-damage-event,cut-log}.md`.
Not verified: that any fix makes a card supported (no implementation or runtime test); open-PR overlap (no network); rulings and card text come from MTGJSON 2026-11-02
(the baseline worktree has no AtomicCards.json), coverage data from 2026-11-14.
