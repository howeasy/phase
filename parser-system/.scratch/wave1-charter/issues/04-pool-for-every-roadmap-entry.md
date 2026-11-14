# Compute a pool for every roadmap entry at fresh main

Type: task
Mode: AFK
Status: open
Blocked by: 01, 02, 03
Label: wayfinder:task

## Question

Run a selector for each entry in `docs/ROADMAP.md` against the fresh baseline and record, per entry: cards matched,
single-gap cards, the distinct parse shapes among them, and the churn of its seam files. Entries whose single-gap pool
is under 15 are marked as below threshold. Selectors come from the adopted corpus assets and the deterministic toolkit;
precision is checked on a sample read by hand.
