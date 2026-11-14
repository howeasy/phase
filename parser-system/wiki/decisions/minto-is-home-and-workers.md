# Minto is the home and the workers

On 2026-11-14 the user said the minto hosts are the primary workers and storage for this project; they run Syncthing and
are the home of phase. The user chose `/storage/projects/phase-handoff/parser-system/` as the project home (including this
wiki). Checked 2026-11-14 on minto-1: Syncthing shares `phase-handoff` (about 150 GB), `phase-preserve` and two retirement
folders; `/storage/projects/parser-m0` is not shared. After the copy, minto-2, -3 and -4 had the project files and the
67.5 MB coverage file within about 20 seconds.

Ownership, so nothing is edited on both sides: the chief of staff authors `wiki/`, `docs/`, `CLAUDE.md`, `GLOSSARY.md`,
`briefs/`, `tools/`; workers author `results/<ticket>/`, `out/` and their own ticket's answer. The PC worktree branch
`claude/parser-system` is git history of docs only.

Workers: one fresh headless Claude session per ticket, started with `tools/ticket-worker.sh <NN>` on an idle host (tmux,
Sonnet, medium effort), procedure in `briefs/WORKER-COMMON.md`. First two started 2026-11-14 18:22 UTC: ticket 02 on minto-1,
ticket 10 on minto-4 (minto-2 and -3 were busy with fleet workers).

Skills: on 2026-11-14 the hosts had none of the PC's Matt Pocock skills and no node. The user said to load them if
`claude -p` needs them. Four (`research`, `grilling`, `domain-modeling`, `prototype`, from `mattpocock/skills@d1478fcb`,
v1.3.2) were put in the project folder's `.claude/skills/`; a headless session started there listed them (checked on
minto-1). See the memory note `minto-workers-need-skills`.
