# Audit a sample of the census rows (reader B)

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

`phase-ast/data/confirmed-misparses.toml` holds 2,998 rows, the verdicts of a model census, not human review; its header
claims about 82.6% confirmation. On the fresh baseline, 2,951 of the 6,204 single-gap cards are held unsupported only by one of
these rows, and a phase can flip them only by deleting the row. How many of the rows are wrong because the card already
parses correctly for the cited clause? This is a blind duplicate: reader A (ticket 16) labels the same sample independently.
Do not read ticket 16 or `results/16/`.

Sample (exactly): take the row keys of the file in the order they appear, then
`random.Random(20261114).sample(keys, 100)`. For each sampled row read: the card's Oracle text (`out/coverage-data.json`,
`oracle_text`), the census class and cited clauses (the row), and the parsed result (`out/card-data.json`: the `parse_details`
tree of that card). Judge ONLY the cited clauses, with this rubric:
- `PARSE-RIGHT`: the parsed tree carries every element the cited clause states (subject, object, qualifiers, counts, player
  scope, duration, condition) and nothing contradicting it.
- `PARSE-WRONG`: at least one element the clause states is missing or wrong in the parsed tree; name the element.
- `UNSURE`: the parsed tree does not show enough to tell (for example fields not rendered in `parse_details`); name what
  would settle it.
Write `results/17/labels.json` (`[{"key", "class", "label", "element", "reason"}]`, reason at most 20 words), and
`results/17/REPORT.md`: the counts per label, the rate of `PARSE-RIGHT` with a 95% interval (Wilson), the per-class
breakdown, the list of every `PARSE-RIGHT` key, and what you could not verify. No rows are deleted or edited; nothing is
posted anywhere. Do not run the parser or any build.

## Answer

Sample: `random.Random(20261114).sample(keys, 100)` over the 2,998 keys of the TOML at base 2e83200477. Labels in `results/17/labels.json`, report in `results/17/REPORT.md`.
Result: PARSE-RIGHT 6, PARSE-WRONG 71, UNSURE 23. PARSE-RIGHT rate 6% (Wilson 95%: 2.8% to 12.5%); even counting every UNSURE as right the upper bound is 29% (21% to 39%). So about 94% of rows are not shown to be wrong-census; the rows look largely valid.
Not verified: the 23 UNSURE (fields not rendered in `parse_details`), whether the 6 PARSE-RIGHT are truly right in engine data structures (rendered tree only), no parser run. Note: `parse_details` lives in `out/coverage-data.json`, not `out/card-data.json` (which has no such field); used the coverage file.
