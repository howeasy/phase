# parser-system

Project: raise the number of supported cards in `phase-rs/phase` through **system-level** changes to the Oracle parser
and the engine, never per-card fixes. The plan is `docs/ROADMAP.md` (canonical; agreed with GPT 6.1 Sol after review).
This folder is the project root. The repository above it is upstream phase and is not ours to edit from here.

## Where things live

- **Home (decided with the user, 2026-11-14):** `/storage/projects/phase-handoff/parser-system/` on the minto hosts,
  synced by Syncthing to all four. Everything workers read or write is there. The minto hosts are the workers and the
  storage; the PC is for conversation only.
- **Ownership, so nothing is edited on both sides:** the chief of staff (this session) authors `wiki/`, `docs/`,
  `CLAUDE.md`, `GLOSSARY.md`, `briefs/` and `tools/`, and pushes them to the home by tar over ssh without deleting. Workers
  author only `results/<ticket>/`, `out/`, and their own ticket's `## Answer`/`## Progress`. The map (`map.md`) is
  chief-owned: a worker's Decisions line goes in `results/<ticket>/map-line.md` and the chief merges it (two workers on
  different hosts editing one synced file made Syncthing conflicts on 2026-11-14; `tools/merge_map_conflict.py` repairs one).
  After the migration the home is the source of truth for tickets and the map; the PC branch `claude/parser-system` is
  a git history of docs, refreshed from the home at milestones.
- **Workers:** one fresh headless Claude session per ticket, started on an idle host with `tools/ticket-worker.sh <NN>`
  (tmux, Sonnet by default, logs in `phase-handoff/wrangle/logs/ps-<NN>.*`). Procedure: `briefs/WORKER-COMMON.md`.
  The chief of staff briefs, reads reports and checks; it does not do the work.
- Product changes are made in **separate per-phase worktrees on the fleet** (`/storage/projects/parser-m0/wt/<phase>`),
  each branched from current `phase-rs/phase` main. One phase, one worktree, one PR.
- `docs/ROADMAP.md` plan and verification loop. `docs/adr/` decisions. `docs/agents/` skill configuration. `wiki/`
  the chief of staff's dated memory (start at `wiki/index.md`). `tools/` scripts. `charters/` the wave-1 charter once
  cut. `.scratch/` local tickets and the map. `results/` and `out/` worker outputs.
- Peer research assets (Qwen peers) are still written to `E:\Howard\phase-workspace\wrangle\{corpus,m0}` on the PC and
  are copied to the home when judged.

## Rules

- **No builds, tests, cargo or pnpm on this PC.** Everything that compiles runs on minto hosts, in dedicated
  directories under `/storage/projects/parser-m0` and `/storage/targets/parser-m0`. Never touch the fleet lanes.
  Use only idle hosts, at most two or three workers per host.
- **Do not produce numbers that age.** `main` moves about hourly. Card pools, seam line numbers, scope-path counts and
  unit cuts are made just in time for the one phase about to start, on fresh `main`. Durable work (card text, rules
  text, re-runnable selectors and tools) can be done ahead.
- **A class, not a card.** A phase must cover a category of cards; engine work is in scope when it unlocks a large
  class. A card-facing phase with under 15 single-gap cards at its branch point is not scheduled.
- **Measured by cards that newly parse correctly and are supported.** Turning a silent misparse into an honest failure
  is a side effect, reported separately.
- **Every phase passes the verification loop** in `docs/ROADMAP.md` section 3 and upstream's own gates (Gate A, the
  review skills, `address-review`).
- **Local-model peers do text and rules facts only.** Judgement work (cuts, seams, ranking) stays with stronger
  models. Verify every peer output before use; see `E:\Howard\phase-workspace\wrangle\m0\QWEN-LOG.md`.
- Never push a branch, comment on GitHub, or edit a PR without the user's say-so.

## Agent skills

### Issue tracker

Local markdown under `.scratch/` in this folder. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels, recorded as `Status:` lines in ticket files. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` in this folder. See `docs/agents/domain.md`.
