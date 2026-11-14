# Report: ticket 10, charter and addenda templates

Did: read WORKER-COMMON, CLAUDE.md, GLOSSARY, map, tickets 10 and 09. Wrote two templates from 09's decisions.

Files:
- `charters/_TEMPLATE.md`: charter file shape (Overview, Queue, Phases, Drift rules, Review log) and one phase-entry
  block with Goal, Class, Scope rule, Architecture decisions, Evidence promised, Addenda file, Deferrals,
  Needs on main, Sequence after. A header comment lists mechanical rules R1-R7.
- `charters/_ADDENDA-TEMPLATE.md`: one-line addenda, four fields (date, decision touched, what drifted, effect).
- Ticket 10: `## Answer` added, `Status: resolved`. Map: one line added under Decisions so far.

Checks run (in the project folder):
- grep for glob characters on scope bullet lines of `_TEMPLATE.md`: no match.
- grep count of each of the nine entry fields: 1 each.

Not verified:
- Wording against upstream `engine-implementer/chartered.md` and the `review-engine-plan` charter-mode checklist.
  `/storage/projects/parser-m0/phase` does not exist on this host, so I did not read upstream; templates follow ticket
  09's summary only.
- No checker script was written; R1-R7 are manual or grep checks for now.

DONE
