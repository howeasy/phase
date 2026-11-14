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

First results, 2026-11-14: workers for tickets 02 and 10 both exited 0 within about a minute of starting and wrote
reports (`results/02/REPORT.md`, `results/10/REPORT.md`). The chief checked them: the ticket 02 scripts' tests pass and
the fixed `fix_order.py` gives 6,937 unsupported cards on `out/coverage-data.json`; the ticket 10 worker could not compare
its templates with upstream because the hub clone existed only on minto-1, and the chief found one gap against the
charter-mode checklist (no premise record per phase), fixed in `charters/_TEMPLATE.md` rule R8. Fleet workers do not
notify the chief when they finish; the chief learned this by looking, and arms a one-shot background watcher on each
worker's `wrangle/logs/ps-<NN>.done` file.

Upstream reference: `/storage/projects/parser-m0` is not synced. On 2026-11-14 `tools/ensure-hub.sh` created a hub clone of
phase-rs/phase and a detached worktree `wt/baseline` at `2e83200477` on minto-2, -3 and -4 (minto-1 already had them).
