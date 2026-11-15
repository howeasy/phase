# Ticket 24: size a census release by parse signature
Base `2e83200477` (`out/BASE_SHA.txt`). Tool `tools/census_signatures.py` (normalisation written in its docstring, SIG_VERSION 1).
Run: `python3 -I tools/census_signatures.py out/coverage-data.json /storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml results/24`
Re-run into an empty dir gave byte-identical `groups.json` and `sample.json`. No rows edited, no build, no parser run, nothing posted.
## Numbers (2,998 rows; 4 hidden-key rows matched by name)
- Cited clause located in `parse_details`: 2,573 rows (after letting "this creature" etc. match "~"). Unlocated: 382 (clause is a superset of any
  node's source_text, e.g. the parser dropped words). Dirty locus (an unsupported node, diagnosis or gap inside it): 43, not flagged.
- Distinct signatures over the 2,573 located rows: 2,372 (almost every clause is unique; sharing is rare).
- Flagged (every clause signature carried by >= 3 supported cards): **250 rows, 143 groups, all 250 are single-gap cards**.
  97 groups hold 1 card, 46 hold 2 or more, 22 hold 3 or more; largest 10, then 8, 8, 8, 6. Top 10 groups = 67 cards, top 40 = 141.
- Evidence bar (<= 10 shapes per release PR): one PR of the 10 largest groups releases at most 67 cards; all 250 need 15 PRs.
  The two largest groups already clear 15 (18 cards). Only 1 group reaches 10 cards.
- Largest groups (`groups.json` `top40`): Genju of the Cedars "It's still a land." (10 rows; 37 supported share it),
  Errantry "and can only attack alone." (8), Cheap Ass "{½} less" (8), Dragonblood Twins "Double team" (8), Abstruse Archaic (6).
## Precision (20 random flagged rows, `random.Random(20261114)`, rubric of ticket 16; `labels.json`)
PARSE-RIGHT 3 (15%, Wilson 95% 5.2% to 36.0%), PARSE-WRONG 14, UNSURE 3 (up to 6 = 30%, 14.5% to 51.9%).
Base rate from tickets 16/17: 14% and 6%. So the signature test does NOT beat the base rate: the flagged set is no cleaner than a random row.
RIGHT: pillar of flame, sunspring expedition, titanic brawl. UNSURE: frost trickster, nagao, ludevic.
Why: the signature ignores qualifiers the parser dropped, so a clause that lost "Dragon", "blue and/or black", "nonland, same name",
"emblem" shares its tree with supported cards that never had them (12 of 14 WRONG are dropped or missing elements). 49 of the 141
top-40 rows are `dropped_qualifier`. Cost clauses are only judged from `card-data.json` (cost is not in `parse_details`).
Expected correct releases: about 38 of 250 (13 to 90, from the interval), not measured.
## Files
`tools/census_signatures.py`, `results/24/groups.json` (stats, top40 with keys, size list), `sample.json` (20 dossiers), `labels.json`.
## Not verified
- Labels are one reader's reading of trees and `card-data.json` (read-only), not runtime. n=20: the interval is wide.
- Signature drops source_text by design; a text-aware signature was not tried. 382 unlocated rows were not examined further.
- Supported cards sharing a signature may themselves be wrong; "supported" is the coverage flag only.
- Whether the engine defaults settle frost trickster, nagao, ludevic (named in `labels.json`).
DONE
