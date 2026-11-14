# Worker procedure for one wayfinder ticket (read fully first)

You are a fresh worker session. You resolve exactly ONE ticket of the map in `.scratch/wave1-charter/`. Nobody will
answer questions: work to the end and write your report. Say "not verified" for anything you did not check. Never
invent a number, card name, file path or line number; every claim cites a file, a command you ran, or a commit.

Project folder (the home of this project, synced to all fleet hosts):
`/storage/projects/phase-handoff/parser-system/`. Read, in this order: `CLAUDE.md`, `GLOSSARY.md`,
`.scratch/wave1-charter/map.md`, your ticket file, then only what the ticket points at.

## Procedure

1. **Claim.** Set `Status: claimed` in your ticket file before any work (if it is not already).
2. **Do the work** the ticket's Question asks, nothing beyond it. Put every artifact under `results/<NN>/` (create it).
   Scripts you build that the project keeps go in `tools/` only if the ticket says so.
3. **Verify.** Re-run what you built from a clean state before claiming it works. Record the exact commands.
4. **Record.** If, and only if, the whole Question is answered: append an `## Answer` section to the ticket (what was
   done, the numbers, pointers to files, what is not verified), set `Status: resolved`, and write the one line for the map's
   `## Decisions so far` (gist, linked to your ticket) to `results/<NN>/map-line.md`. Do NOT edit `map.md`: the chief of
   staff adds the line, because workers on different hosts editing one synced file create Syncthing conflicts
   (this lost a line on 2026-11-14). If only part is done, leave `Status: claimed`, append
   `## Progress`, and say what is left.
5. **Report.** Write `results/<NN>/REPORT.md` (at most 40 lines): what you did, commands, headline numbers, files, what
   is not verified. The last line is exactly `DONE` or `BLOCKED: <reason>`.

## Hard rules

- Do not push, comment on GitHub, open or edit a PR, or create issues. No network except what the ticket names.
- Do not edit `map.md`, `wiki/`, `docs/`, `CLAUDE.md`, `GLOSSARY.md`, any other ticket, or anything outside the project folder and
  `/storage/projects/parser-m0/`. Do not touch the fleet lanes (`/storage/projects/phase-lanes/`), other worktrees, or
  other hosts' checkouts.
- No `cargo`, `pnpm` or test runs unless the ticket explicitly says so. Python 3 and git (read-only) are fine.
- Perishable facts (pools, line numbers, file counts) carry the base commit they were measured at.
- To read upstream code, use the hub clone and the detached baseline worktree on THIS host:
  `/storage/projects/parser-m0/phase` and `/storage/projects/parser-m0/wt/baseline` (not synced between hosts; if a
  directory is missing, run `bash /storage/projects/phase-handoff/parser-system/tools/ensure-hub.sh`).
- The fresh coverage baseline is `/storage/projects/phase-handoff/parser-system/out/coverage-data.json`; its base commit
  is in `out/BASE_SHA.txt`. The read-only hub clone of upstream phase is `/storage/projects/parser-m0/phase`; a detached
  worktree at the base commit is `/storage/projects/parser-m0/wt/baseline`.
- Keep outputs small: pointers and summaries, not pasted data.
