# Build the deterministic census toolkit

Type: task
Mode: AFK
Status: resolved
Blocked by: 01
Label: wayfinder:task

## Question

Scope reduced 2026-11-14 with the user: wave 1 needs only two scripts, not the full toolkit. Verify, on the fresh
baseline, the two scripts already written in `tools/`: `fix_order.py` (greedy fix-order ceiling over gap handlers;
usage `python3 fix_order.py <coverage-data.json>`) and `churn.py` (commits touching given files in the last N days;
usage `python3 churn.py <repo> <days> <file>...`). Run both against `out/coverage-data.json` and the hub clone, fix any
defect, add a short usage test for each under `tools/tests/`, and record their output for the base commit in
`results/02/`. The seam-drift check, rules-from-source extraction and the shared inventory module are not part of this
ticket: they are made just in time for a phase (the drift check at each phase's start), or the Qwen corpus already
covers them.

## Answer

Verified `tools/fix_order.py` and `tools/churn.py` at base 2e83200477 (`out/BASE_SHA.txt`; hub clone HEAD is the same commit).

- Defect fixed in `fix_order.py`: it keyed cards by `card_name`, so 3 names shared by 5 entries (Mishra, Lost to Phyrexia x3;
  Urza, Planeswalker x3; Channel x2) collapsed to 3 and the script reported 6,932 unsupported cards instead of the
  baseline's 6,937. It now keys by list index and reports 6,937. Top handler counts rose by 1-2 (e.g.
  `Misparse:dropped_qualifier` 582 -> 584). Still 9 handler classes to flip half.
- Defect fixed in `churn.py`: a failed `git log` (bad repo path) printed zeros as if there were no churn; it now exits non-zero.
  Not changed: a misspelt file path inside a valid repo still reports 0 (git cannot tell it from no commits).
- Tests: `tools/tests/test_fix_order.py`, `tools/tests/test_churn.py` (run `python3 -I tools/tests/test_<name>.py`; both print `ok`).
- Outputs: `results/02/fix_order.out` (top 25 handlers), `results/02/churn_sample.out` (sample run, 14 days, `oracle.rs` and
  `README.md`; the file list is a placeholder, real seams are chosen per phase).
- Not verified: the ceiling's meaning (upper bound; `Misparse:*` handlers come from a model census); churn on real seam files.
