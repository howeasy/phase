# Cut phase R4 (projected-player unit)

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

Cut the wave-1 phase **R4, projected-player unit** (a player named by a referent or iteration scope is the subject, actor or
recipient of an effect: "that player discards", "that player shuffles", "that player pays"; 28 single-gap cards at the
baseline per `results/11/`) into a charter entry in the format of `charters/_TEMPLATE.md`, at base `2e83200477`, on minto-1.
Method: engine-planner Charter mode as written in
`/storage/projects/parser-m0/wt/baseline/.claude/skills/engine-planner/SKILL.md`, and the charter-mode checklist in
`.../review-engine-plan/SKILL.md` (read the files; the skills are not loaded for you). Inputs: `results/11/REPORT.md` and
`results/11/work/final.json` (the unit's cards and seams), `docs/ROADMAP.md` entry R4, `results/04/pools.json`, the in-flight
PR findings in ticket 07 (10636/10637 mention the area), `GLOSSARY.md`.

Produce under `results/26/`: (1) `R4-entry.md`: the phase entry, every field, scope as literal paths with no globs, architecture
decisions only, deferrals each naming a landing phase (the possessed-zone unit of 15 is deferred), `Needs on main`, `Sequence
after`, no assertions about how the code behaves today; (2) `premise-R4.md`: the premise record: the unit's card list at the
base with count, and rulings for a spread of 12 cards verbatim from
`/storage/projects/parser-m0/wt/baseline/data/mtgjson/AtomicCards.json` (and the rulings digests in `corpus/referents/rulings.md`
may be cited, not copied); (3) `cut-log.md`: seam verification by name, sibling-path enumeration (every pause, resume, answer,
save/restore or replay route a player reference can take; the maintainer reviews by tracing every path), the counted scope
paths by reading, the phase-fit result, the file overlap against open PRs, time per step; (4) the shapes: a list of the
distinct parse shapes the unit changes, with a count, to check the evidence bar of at most ten.
No builds. Do not write into `charters/` (the chief assembles the charter). List what you could not verify.

## Answer

Done at base 2e83200477 by reading, no parser run. Files in `results/26/`: `R4-entry.md` (charter entry), `premise-R4.md` (28-card list, 12 cards' text and rulings verbatim), `cut-log.md` (seams, nine sibling paths, scope count, overlap), `shapes.md` (10 shapes), `unit-cards.json`.
The 28-card unit is cut to 23 cards in 10 shapes (the evidence-bar maximum, zero slack); 5 cards (gain control, copy/cast, damage recipient, attack requirement) are deferred to a new phase R4b, which the chief must add. Not verified: PR file overlap, the other cuts' overlap, save/restore round trip, any parser behaviour, and whether 15 of the 23 have no second gap. Shape 8 may split and break the bar; shape 2 may already parse.
