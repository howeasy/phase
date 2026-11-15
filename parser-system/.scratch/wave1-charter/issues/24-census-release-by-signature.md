# Size a census release by parse signature

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

The pool checks (tickets 11 to 15, 19 to 22) found many single-gap cards whose parse already carries what the cited clause
states and that are held unsupported only by a row in `confirmed-misparses.toml`: for example R2's 21 search-then-put
tutors, which parse the same way as 794 supported cards (`SearchLibrary` then `ChangeZone` with target `Any`). The census
pilot (ticket 23) confirmed four such rows at runtime. A phase that releases such rows would delete them in one change.
How many rows could be released, grouped by parse signature, so one witness per signature covers many cards?

Define a **clause signature**: the parsed result of the cited clause in `out/coverage-data.json` (`parse_details`; nodes carry
`source_text`, labels and details) with card-specific text removed (card names, numbers normalised, order of children kept).
Decide the exact normalisation yourself, write it down, and keep it stable. Then, for all 2,998 rows:
(1) compute each row's signature (rows where the cited clause cannot be located in the parse are counted separately);
(2) count the SUPPORTED cards in the coverage data that have the same signature in the same kind of clause;
(3) report the rows and the single-gap cards (`gap_count == 1`) whose signature is shared by at least 3 supported cards,
grouped by signature: the 40 largest groups with size, an example card and clause, and the number of supported cards sharing it;
the number of distinct signatures; and how many groups would fit the evidence bar of at most ten shapes per release PR;
(4) precision: take 20 random flagged rows (`random.Random(20261114)`), judge each with the rubric of ticket 16
(`PARSE-RIGHT / PARSE-WRONG / UNSURE`, judging only the cited clause against the parsed tree) and report the PARSE-RIGHT
rate among flagged rows next to the 6% to 14% base rate from tickets 16 and 17.
Write `tools/census_signatures.py` (repeatable on a later baseline), `results/24/REPORT.md` (the standard report),
`results/24/groups.json`, and `results/24/labels.json` for the 20. No rows are deleted or edited, nothing is posted, no
builds. List what you could not verify.

## Answer

At base 2e83200477, `tools/census_signatures.py` located the cited clause for 2,573 of 2,998 rows (382 unlocated, 43 dirty).
250 rows (all single-gap cards) in 143 signature groups share a signature with at least 3 supported cards; 46 groups hold 2+ cards,
the 10 largest hold 67 cards (fits one PR at 10 shapes), largest group 10. Precision is poor: of 20 random flagged rows 3 are
PARSE-RIGHT (15%, Wilson 5.2% to 36.0%), 14 WRONG, 3 UNSURE, no better than the 6% to 14% base rate, because the signature
cannot see dropped qualifiers. So a signature release is not a phase on its own. Files: `results/24/` (REPORT, groups.json,
labels.json, sample.json). Not verified: runtime, n=20, unlocated rows, text-aware signature.
