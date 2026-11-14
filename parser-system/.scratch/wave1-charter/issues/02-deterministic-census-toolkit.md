# Build the deterministic census toolkit

Type: task
Mode: AFK
Status: open
Blocked by: 01
Label: wayfinder:task

## Question

Build, as plain scripts in `tools/` that run on any coverage file, with no model in the loop: the fix-order ceiling
(greedy over gap handlers, generalised from `fix_order.py`); seam churn from git history; a seam-drift check that tells
whether cited `file:line` ranges changed since a base commit; the Comprehensive Rules citations that the parser source
already carries, grouped by file, with exact text from the rules file; and one shared clause-splitting and
normalisation module for phrase inventories. Verify each against the baseline from the first ticket.
