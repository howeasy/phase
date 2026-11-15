# Report 26: cut phase R4 (projected-player unit), base 2e83200477, minto-1

Did: read WORKER-COMMON, CLAUDE.md, GLOSSARY, map, ticket; the engine-planner charter mode and the review-engine-plan charter checklist; `results/11`; grepped the baseline worktree for seams and player-reference routes; read the parse export `out/card-data.json` for the 28 cards. No builds, no parser run.

Commands: python3 -I scripts over `results/11/work/final.json`, `out/card-data.json` and the baseline `AtomicCards.json` (version 5.3.0+20261114); grep and sed in `/storage/projects/parser-m0/wt/baseline`.

Headlines:
- Unit of 28 (consumers K6 17 + K7 11) cut to 23 cards in 10 parse shapes; 5 cards deferred (gain control, copy/cast, damage recipient, attack requirement). Ten is the evidence-bar maximum, so there is no slack.
- 12 literal scope paths (8 parser, 2 engine resolvers, 1 test directory, 1 toml).
- Nine sibling routes for a player reference listed in cut-log.md (trigger stamp, resolution binding, optional accept, replacement, fan-out, resolver, serde, retarget, coverage).

Files (`results/26/`): R4-entry.md, premise-R4.md, cut-log.md, shapes.md, unit-cards.json, map-line.md. Ticket 26 set to resolved with an Answer; `charters/` and `map.md` not touched.

For the chief to decide: landing phase `R4b` (four deferred shapes plus the possessed-zone unit) does not exist in the roadmap; ROADMAP R4 says "Needs on main: R1" but the entry says none; the damage-recipient shape may belong to ticket 28.

Not verified: overlap of the scope with open PRs 10636, 10637 and others (no network); overlap with the cuts of tickets 27 and 28 (their results were empty); whether a mid-prompt snapshot round-trips the scoped-player stamp; shape grouping (shape 8 may split, shape 2 may already parse); that 15 of the 23 cards have no second gap; rulings of the 16 unit cards outside the spread of 12; no parser probe.

DONE
