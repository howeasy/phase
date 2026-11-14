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

- [Fresh coverage baseline at current main](issues/01-fresh-coverage-baseline.md): done at base 2e83200477: 36,287 cards, 6,937 unsupported (same total as 2026-11-10), 6,204 single-gap; outputs on minto-1 under `/storage/projects/parser-m0/out/`.
- [Charter format, review loop and sequencing under the cap of two](issues/09-charter-format-and-review-loop.md): one charter file plus an addenda file per phase; Sol certifies (only corrections left, three rounds at most); queue with a window of two and a file-disjoint rule; upstream's addenda and re-charter rules plus a drift check at each phase start. Each phase runs as an ordinary single-phase run, not an upstream chartered run.
- [How a phase's newly supported cards are attributed and receipted](issues/06-attributing-and-receipting-supported-cards.md): the hosted comment never lists newly supported cards; the local run is the receipt (base and head, pinned inputs); "corrected but unsupported" must be assembled; no tool separates overlapping phases.
- [In-flight PRs that touch the same seams](issues/07-in-flight-prs-on-the-same-seams.md): R1 is not blocked by 10636/10637 (neither edits its functions); N7a/N7b must follow 10637 and 10477; N1 to N3 collide with three community PRs; R2/R6 overlap four engine PRs.
- [Deterministic census toolkit (two scripts)](issues/02-deterministic-census-toolkit.md): `fix_order.py` and `churn.py` verified at base 2e83200477, one defect fixed in each (name-keyed collapse of 5 entries; silent git failure), usage tests in `tools/tests/`, outputs in `results/02/`.
- [Pool for every roadmap entry](issues/04-pool-for-every-roadmap-entry.md): at base 2e83200477, 47 entries: 30 candidates (union 2,165 single-gap cards, entries overlap), 11 below 15, 6 no pool; precision by hand 4/8 to 8/8, R1 weakest; `tools/pools.py`, `results/04/pools.md`.
- [Charter and addenda templates](issues/10-charter-and-addenda-templates.md): `charters/_TEMPLATE.md` and `charters/_ADDENDA-TEMPLATE.md` written to ticket 09's format, with rules R1-R8 (R8, the premise record, added by the chief after comparing with upstream's charter-mode checklist).
- [Choose the six wave-1 phases](issues/05-choose-the-six-wave-1-phases.md): chosen by the user on 2026-11-14: N1, R4, C5, N4, Q3, P3, queued as three file-disjoint pairs (N1+C5, R4+Q3, N4+P3); R2, R3, N2, N6c, R1 and P1a left to later waves with reasons recorded; the first cut is N1.

## Not yet specified

- The cut and charter entry for the five phases after N1 (C5, R4, Q3, N4, P3): which files, units (C5 picks one verb)
  and dependencies. Graduates into one ticket each once the prototype cut of N1 has shown what a cut costs.
- Running the review of the assembled charter, and how many rounds. Graduates once a charter draft exists.

## Out of scope

- Executing any phase (implementation, PRs, address-review rounds): they run through phase's own pipeline.
- Charters for waves 2 and later, and anything needing the maintainer's agreement (nested sub-clause identity).
- The cost-grammar, Alchemy and long-tail clause-head tracks.
- A design proposal to the maintainer (ruled out by the user).
- Weighting the ranking by format.
