# Audit all census rows with two blind readers

Type: task
Mode: AFK
Status: claimed
Blocked by: none
Label: wayfinder:task

## Question

Label every row of `confirmed-misparses.toml` (2,998 at the baseline) with two blind readers using the rubric of tickets 16
and 17, in batches of 100 rows, the readers chosen as the pilot (ticket 29) allows (Qwen peers, and fleet Sonnet workers for
the share they cannot take). Produce per row: both labels, the agreement, and a `consensus-right` list of rows both call
PARSE-RIGHT, a `consensus-wrong` list, and a disagreement list for a third reading. Report the whole-file rate of consensus
PARSE-RIGHT with an interval and the count of single-gap cards it would release. No rows are deleted; no builds.
