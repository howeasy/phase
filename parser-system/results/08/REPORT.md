# Report: ticket 08, prototype cut of N1 (HITL: not resolved, awaiting the user)

Base 2e83200477, minto-1, no cargo, no builds (no new variant proposed, so no scratch worktree).

What I did: verified N1's seams in code, sorted its 162 single-gap pool cards by exclusion shape using the parsed output in
`wt/baseline/client/public/card-data.json`, split into units, wrote the entry and the premise record, logged each step.

Headline finding: N1 as chartered in the roadmap does not clear the 15-card floor as one unit.
- 61 of 162 pool cards already carry the exclusion in their parse (their gap is a census row; not verified why).
- 27 + 20 + 12 are verb-frame or condition gaps owned by C5 and the P-track; 6 + 5 + 4 are cast-origin, attach and choice-domain.
- Real type-phrase exclusion gaps: at most 27 cards over four consumers: not-named (3), other-than noun list (8),
  non-subtype recipients and sources (12, mixed), Enchant line (4).
- Phase-fit: T1 true (4 units), T2 false (about 7 paths, no new variant), so the gate does not fire; the class floor fails.
- The roadmap's seam cite is half right: "other than" lives in `oracle_target.rs`, not `oracle_nom/filter.rs`.

Decision for the user: (a) keep N1 as the one-unit entry in `N1-entry.md` (not-named + other-than list) and accept it is
under 15, (b) choose a different first phase (R4 8/8 precision, or N4), (c) widen N1 to the four units and accept T1.
I recommend (b) or a re-measured (c); not decided by me.

Files (`results/08/`): `N1-entry.md`, `premise-N1.md` (162 names, 12 rulings verbatim, MTGJSON 5.3.0+20261114),
`cut-log.md`, `work/` (scripts and JSON; run `python3 -I` from the project root: `n1_clauses.py`, `classify.py`, `unimpl.py`,
`blocker.py`, `bucket.py`, `premise.py`).
Not verified: causation (no parser run), counted scope paths (no compiler), overlap with PRs 10752/10740/10477 (no
network; ticket 07 summary only), why the 61 census rows exist, stamped times are lower bounds.
Ticket left `Status: claimed` with `## Progress`; no map-line written.

DONE
