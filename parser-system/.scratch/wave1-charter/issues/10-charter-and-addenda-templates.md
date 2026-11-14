# Write the charter and addenda templates

Type: task
Mode: AFK
Status: resolved
Blocked by: 09
Label: wayfinder:task

## Question

Write `charters/_TEMPLATE.md` (the shape of one phase entry and of the charter file) and
`charters/_ADDENDA-TEMPLATE.md` exactly as decided in the charter-format ticket, so the prototype cut has a place to
put its result and the review can check entries mechanically: sections present, scope entries without globs, every
deferral naming a landing phase, `Needs on main` and `Sequence after` lines, no code-state assertions.

## Answer

Wrote `charters/_TEMPLATE.md` (charter file shape plus one phase-entry block) and `charters/_ADDENDA-TEMPLATE.md`,
following the decisions in ticket 09. Each phase entry has: Goal, Class (pool selector id), Scope rule (literal paths,
no globs), Architecture decisions, Evidence promised, Addenda file, Deferrals (each with a landing phase), Needs on main,
Sequence after. Rules R1-R7 sit in a header comment so review can check mechanically: sections present, no globs,
deferrals name a landing phase, both dependency lines present, no assertions about today's code, no aging numbers. The
charter file also carries Queue (window of two), the drift rules verbatim from 09, and a review log (three rounds, then
ask the user). Addenda lines are four fields: date, decision touched, what drifted, effect.
Not verified: wording against upstream's `engine-implementer/chartered.md` and the `review-engine-plan` charter-mode
checklist (the hub clone `/storage/projects/parser-m0/phase` is absent on this host; I did not read fleet lanes). The
review should compare the R-rules to that checklist. No automated checker script was written (not asked for).

## Chief check (2026-11-14)

The worker could not compare its wording with upstream (no hub clone on its host; since fixed on all four hosts by
tools/ensure-hub.sh). Compared by the chief against the charter-mode checklist in review-engine-plan: one gap, no
premise record per phase (charter mode keeps engine-planner Step 0 and carries the Step 0.5 record). Added rule R8 and a
"Premise record" field to charters/_TEMPLATE.md. The prototype cut fills the field for the first real phase.
