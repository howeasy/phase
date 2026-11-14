# Judge the Qwen corpus output and adopt what holds

Type: task
Mode: AFK
Status: open
Blocked by: none
Label: wayfinder:task

## Question

When the three Qwen peers finish, score each family against the rubric and stop rules in
`wrangle/m0/QWEN-LOG.md` (re-run selectors on both data files, recompute precision on an independent sample, read 25
gold labels, grep every rule number and its text, recount top inventory items, check the wave-2 cross-validation).
Adopt the families that hold into this project's `corpus/` folder, and record which ones were rejected and why. If a
stop rule fires, record that Qwen is out for this kind of work.
