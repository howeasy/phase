# Report: ticket 02 (census toolkit, reduced scope)

Base commit 2e83200477 (hub clone and `out/BASE_SHA.txt` agree).

What I did
- Ran `fix_order.py` on `out/coverage-data.json` and `churn.py` on the hub clone; looked for defects.
- `fix_order.py` keyed by `card_name`, dropping 5 entries that share 3 names, so it reported 6,932 unsupported instead of
  6,937 (baseline). Now keyed by list index: 6,937; `Misparse:dropped_qualifier` 584, `Effect:unrecognized_clause_head` 533;
  9 handler classes flip half.
- `churn.py` printed zeros when `git log` failed (bad repo path). Now exits non-zero with git's message. A misspelt file
  inside a valid repo still reports 0 (unfixable without extra git calls).
- Added `tools/tests/test_fix_order.py` and `tools/tests/test_churn.py` (stdlib, throwaway repo for churn).

Commands (from project root)
- `python3 -I tools/tests/test_fix_order.py` and `python3 -I tools/tests/test_churn.py` -> both `ok`
- `python3 -I tools/fix_order.py out/coverage-data.json 25 > results/02/fix_order.out`
- `python3 -I tools/churn.py /storage/projects/parser-m0/phase 14 crates/engine/src/parser/oracle.rs README.md > results/02/churn_sample.out`
  (5 distinct commits; sample files are placeholders)

Files: `tools/fix_order.py`, `tools/churn.py`, `tools/tests/`, `results/02/{fix_order.out,churn_sample.out}`; ticket `## Answer`
appended, Status resolved, map Decisions line added.

Not verified: the ceiling's real-world meaning (upper bound; `Misparse:*` from a model census); churn on real seam files;
ran on this PC host only with python3 and read-only git (no builds).

DONE
