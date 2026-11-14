# Report: ticket 04, pool for every roadmap entry

Base commit 2e83200477 (`out/BASE_SHA.txt`; hub clone and baseline worktree at the same commit).

What I did
- Wrote `tools/pools.py`: one regex selector per roadmap entry over each unsupported card's gap clauses (`source_text`, or
  for `Misparse:*` gaps the clauses of the card's row in `confirmed-misparses.toml`), with the churn of each entry's seam files
  via `tools/churn.py` (14 days, hub clone).
- Read 8 matched single-gap clauses by hand per entry (all if fewer), tightened each selector once, re-measured. N6b and C2
  needed a second tightening because the first fix was still wrong.

Command (run from the project folder, twice from clean, byte-identical outputs)
`python3 tools/pools.py out/coverage-data.json /storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml /storage/projects/parser-m0/phase results/04 --precision results/04/precision.json`

Headline numbers
- 47 entries: 30 candidates, 11 below the 15-card threshold (R5, R6, C2, C4b, P1b, P2, Q2a, Q2b, Q2c, X2, A1), 6 no pool
  (M0, N7a, N7b, C3, C6b, Q4).
- Union of single-gap cards over the 30 candidates is 2,165; the per-entry sum is 2,736, so pools overlap heavily.
- Final hand precision 4/8 (N1, C6a) to 8/8; R1 weakest (1/8 verified, 3/8 plausible); R6 had no clear in-class clause.
- Narrow wordings: X1a 19 cards / 10 wordings, X1b 17 / 8, P5 52 / 22, N6d 22 / 14.

Files
- `results/04/pools.md` (the table), `pools.json` (card lists), `precision.json` (hand precision and false hits),
  `pools_first_selector.{md,py}` (first selector, for provenance), `tools/pools.py`.
- Ticket 04 `## Answer` written, status resolved; one line added to the map's Decisions.

Not verified
- Precision is one reader's judgement of class membership, not of whether fixing the class supports the card.
- Overlap between entries is not removed; P1a-P1c are not separable by envelope from clause text; R1, C6a and A2 cannot be
  separated from neighbouring entries by text alone.
- Regex selectors can drift on a later baseline; redo the eight-clause read there.

DONE
