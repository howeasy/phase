# Runtime witnesses for the rows both readers call parse-right

Type: task
Mode: AFK
Status: open
Blocked by: 30
Label: wayfinder:task

## Question

For the `consensus-right` rows from the scale audit (ticket 30), group them by parse shape and write runtime tests (one per
distinct shape, through the public pipeline, as in the pilot of ticket 23) in a scratch worktree on a fleet host; run them;
report which shapes the engine handles as the Oracle text says. The output is the first verified release batch: the rows to
delete (as a patch file only, not applied upstream), the shapes covered with at most ten per batch, the witnesses, and the
list of rows whose tests failed (which therefore stay in the census). Nothing is committed or pushed.
