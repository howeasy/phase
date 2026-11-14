---
status: accepted
---

# Phases are independent single-phase runs, each its own upstream PR from main

Upstream's chartered runs (`engine-implementer/chartered.md`) split one oversized task into sequential phases stacked on one branch, each starting from the previous phase's accepted commit. We do not use that: every phase of this programme branches from current `phase-rs/phase` main, runs the ordinary single-phase pipeline, and lands as its own pull request. The charter is used only as a reviewed decomposition (seams, deferrals that name their landing phase, dependency order, the phase-fit gate on each phase, scope as a rule).

Why: small independent PRs merge before `main` moves (each push waits hours for exact-head CI, `main` changes hourly, recent PRs took 8 to 33 review rounds), and no tool separates the supported-card flips of stacked phases, whereas an independent phase has its own receipt.

## Consequences

- No stacked verification: each phase must pass the verification loop alone, and a phase that needs another's work names it as `Needs on main`, merged first.
- At most two phase PRs are open at once, and only if their scope rules share no file.
- Drift is handled by addenda and re-charter of the remaining phases (see the charter-format ticket in `.scratch/wave1-charter/`), not by rebasing a stack.
