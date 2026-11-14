# Charter format and independent phases

On 2026-11-14 the user decided, in the charter-format ticket (`.scratch/wave1-charter/issues/09-*.md`):

- One charter file (`charters/wave-1.md`) plus one addenda file per phase.
- GPT 6.1 Sol certifies against the charter-mode checklist; certified means a round with only corrections; stop and ask the
  user after three rounds.
- Phases form a queue with a rolling window of two open PRs, and two may be open together only if their scope rules share
  no file.
- Drift is handled by upstream's addenda and re-charter rules, plus a drift check and a fresh pool selector at each phase's
  start.

Reason for the shape: as of `phase-rs/phase@2e83200477`, `.claude/skills/engine-implementer/chartered.md` describes
chartered runs that stack phases on one branch. The user's phases are independent single-phase runs; recorded as
`docs/adr/0001-phases-are-independent-single-phase-runs.md`.
