# Process slips of 2026-11-14

Recorded so the next session does not repeat them. Each is dated; the fix is the standing practice now.

- Claude did the scripting and checking itself instead of briefing workers, against the chief-of-staff and wayfinder
  procedures. Fix: workers per ticket via `tools/ticket-worker.sh`; Claude reads reports and checks them.
- One session resolved several wayfinder tickets (01, 06, 07, 09), where the skill allows one per session apart from
  research. Fix: each remaining task ticket runs as its own fresh worker session.
- Project files and census outputs were first kept on the PC and in an unsynced minto folder. The user wanted minto, the
  synced home of phase. Fix: `/storage/projects/phase-handoff/parser-system/`.
- A first delegation plan asked workers for per-entry seam and scope numbers that go stale as `main` moves; withdrawn
  before sending. Fix: [perishable work just in time](../decisions/just-in-time-cuts.md).
- A claim that the user's open PRs 10636/10637 mention R1's functions was taken from PR text; the diffs did not contain
  them. Fix: check claims about code against the diff or the source, not the description.
- Matt Pocock skills were assumed available to minto workers; none were installed there. Fix: project-scoped skills in the
  synced home, tested with a headless session.
- Three of Claude's own tool calls writing the wiki were interrupted by the user mid-turn; the wiki was written afterwards
  once the skills question was settled.
