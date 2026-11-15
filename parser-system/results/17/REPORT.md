# Ticket 17: census row audit (reader B)

Base commit 2e83200477 (`out/BASE_SHA.txt`). Blind: did not read ticket 16 or `results/16/`.

## What I did
- Loaded `phase-ast/data/confirmed-misparses.toml` from `/storage/projects/parser-m0/wt/baseline` (2,998 rows, unique keys, file order),
  sampled with `random.Random(20261114).sample(keys, 100)` (scripts: /tmp/s17.py, /tmp/s17c.py, /tmp/lab17.py; not kept).
- Joined each key to `out/coverage-data.json` `cards[]` (`card_name.lower()`; all 100 found, one face each) for `oracle_text` and `parse_details`.
  Note: the ticket names `out/card-data.json`, but that file has no `parse_details`; the field is in `coverage-data.json`.
- Labeled by reading the rendered tree against the cited clauses only, per the rubric. No parser or build run. No rows edited.

## Results
- PARSE-RIGHT 6, PARSE-WRONG 71, UNSURE 23.
- PARSE-RIGHT rate 6% (95% Wilson 2.8% to 12.5%). Upper bound if all UNSURE were right: 29% (21.0% to 38.5%).
- Per class (right/wrong/unsure): condition_wrong 0/9/0; cost_wrong 0/0/1; dropped_qualifier 0/17/3; extra_effect 0/2/0;
  missing_effect 1/16/2; other 1/0/0; target_wrong 0/4/6; trigger_wrong 1/1/0; wrong_count 0/2/3; wrong_duration 1/3/1;
  wrong_object 1/12/5; wrong_player 0/3/2; wrong_zone 1/2/0. Classes are small (n of 1 to 20): no per-class rate is reliable.

## PARSE-RIGHT keys (6)
orah, skyclave hierophant; arm with aether; full throttle; entangler; lost days; ral, crackling wit.

## Pattern in UNSURE (23)
Mostly: replacement scope on "that creature would die" (3 cards: `target=self` ambiguous), Role-token attach targets (3),
mass vs targeted RemoveCounter, and fields `parse_details` does not render (splice cost, mana-type mapping, divided damage).

## Not verified
- The UNSURE labels; settling them needs the raw ability structs (engine JSON), not the rendered tree.
- PARSE-RIGHT is judged from the rendered tree only; a hidden field could still be wrong.
- Judgement is a single model reader; reader A (ticket 16) is the comparison. Some PARSE-WRONG rest on a missing detail in the rendering
  (for example #20 style target lines) and I treated an absent element that is rendered elsewhere as missing.
- Rows not sampled; the figure applies to the 2,998 rows only as an estimate. Rows count one face; no multi-face keys appeared.

Files: `results/17/labels.json`, `results/17/map-line.md`; ticket 17 `## Answer` appended, Status resolved.

DONE
