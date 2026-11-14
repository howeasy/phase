# Charter format, review loop and sequencing under the cap of two

Type: grilling
Mode: HITL
Status: resolved
Blocked by: 06
Label: wayfinder:grilling

## Question

What does one phase's charter entry contain, and what does the assembled charter look like, so that charter-mode review
can pass it: scope as literal paths, architecture decisions, deferral list naming the phase that lands each deferred
item, evidence promised per phase (from the attribution research), and how dependencies, "sequence after PR" edges and
the cap of two are expressed? Who runs the review, in how many rounds, and what counts as certified?

## Answer

Resolved 2026-11-14 with the user (four decisions, all as recommended). Grounded in `engine-implementer/chartered.md`
and the charter-mode checklist in `review-engine-plan/SKILL.md`.

Fact that shaped it: upstream's "chartered run" splits one oversized task into sequential phases on a single branch,
each starting from the previous phase's accepted commit. Ours are independent phases, each branched from `main` and
landing as its own upstream PR. So each phase runs as an ordinary single-phase run, and the charter is used as a
decomposition review (green-tree seams, deferrals that name the landing phase, dependency ordering, the phase-fit
gate on each phase, scope as a rule, no assertions about today's code, architecture only).

- **Layout:** one charter file, `parser-system/charters/wave-1.md`, holding every phase entry; one addenda file per
  phase under `parser-system/charters/wave-1.addenda/`. A phase entry carries: goal, scope rule (literal paths or
  directories, no globs, no file inventory), architecture decisions, the class it covers (pool selector id), its
  addenda file, its deferral list naming the phase that lands each deferred item, `Needs on main` (hard
  dependencies) and `Sequence after` (conflict avoidance, including the user's open PRs). Acceptance rows, yield
  floors and claims about how the code behaves today belong in the phase's own plan, not the charter.
- **Certification:** GPT 6.1 Sol reviews against the charter-mode checklist; certified means a round whose findings
  are all corrections (decision findings force a design round); stop and ask the user after three rounds.
- **Cap of two:** phases form an ordered queue with a rolling window of two open PRs. Two phases may be open together
  only if their scope rules share no file, measured at cut time, because no tool separates the flips of overlapping
  phases and they would conflict.
- **Drift:** adopt upstream's addenda and re-charter rules as written (drift that leaves every decision standing is
  one addendum line; drift that breaks a decision re-charters only the remaining phases; when in doubt write the
  addendum; accepted phases are never reworked in place) and re-run the seam-drift check and the pool selector at
  each phase's start. No time-based expiry.
