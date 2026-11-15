# Audit a sample of the census rows (reader A)

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

`phase-ast/data/confirmed-misparses.toml` holds 2,998 rows, the verdicts of a model census, not human review; its header
claims about 82.6% confirmation. On the fresh baseline, 2,951 of the 6,204 single-gap cards are held unsupported only by one of
these rows, and a phase can flip them only by deleting the row. How many of the rows are wrong because the card already
parses correctly for the cited clause? This is a blind duplicate: reader B (ticket 17) labels the same sample independently.
Do not read ticket 17 or `results/17/`.

Sample (exactly): take the row keys of the file in the order they appear, then
`random.Random(20261114).sample(keys, 100)`. For each sampled row read: the card's Oracle text (`out/coverage-data.json`,
`oracle_text`), the census class and cited clauses (the row), and the parsed result (`out/card-data.json`: the `parse_details`
tree of that card). Judge ONLY the cited clauses, with this rubric:
- `PARSE-RIGHT`: the parsed tree carries every element the cited clause states (subject, object, qualifiers, counts, player
  scope, duration, condition) and nothing contradicting it.
- `PARSE-WRONG`: at least one element the clause states is missing or wrong in the parsed tree; name the element.
- `UNSURE`: the parsed tree does not show enough to tell (for example fields not rendered in `parse_details`); name what
  would settle it.
Write `results/16/labels.json` (`[{"key", "class", "label", "element", "reason"}]`, reason at most 20 words), and
`results/16/REPORT.md`: the counts per label, the rate of `PARSE-RIGHT` with a 95% interval (Wilson), the per-class
breakdown, the list of every `PARSE-RIGHT` key, and what you could not verify. No rows are deleted or edited; nothing is
posted anywhere. Do not run the parser or any build.

## Answer

Audited the exact 100-row sample (seed 20261114) at base 2e83200477, blind. Result: PARSE-RIGHT 14, PARSE-WRONG 79,
UNSURE 7. PARSE-RIGHT rate 14.0%, Wilson 95% interval 8.5% to 22.1% (21%, 14.2% to 30.0% if every UNSURE were right).
Extrapolated to the 2,951 row-only single-gap cards: about 413 (251 to 652) flip by deleting the row; not measured on
that subset. Per-class table, PARSE-RIGHT keys and method in `results/16/REPORT.md`; labels in `results/16/labels.json`.
Not verified: no runtime check; reader B agreement unknown; the 2,951 figure not re-measured.
