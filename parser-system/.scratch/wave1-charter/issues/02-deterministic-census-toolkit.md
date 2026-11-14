# Build the deterministic census toolkit

Type: task
Mode: AFK
Status: open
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
