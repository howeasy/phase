# parser-system

Project: raise the number of supported cards in `phase-rs/phase` through **system-level** changes to the Oracle parser
and the engine, never per-card fixes. The plan is `docs/ROADMAP.md` (canonical; agreed with GPT 6.1 Sol after review).
This folder is the project root. The repository above it is upstream phase and is not ours to edit from here.

## Where things live

- This folder is on branch `claude/parser-system`, a docs-and-tools worktree of phase. It is never pushed upstream.
- Product changes are made in **separate per-phase worktrees on the fleet** (`/storage/projects/parser-m0/wt/<phase>`),
  each branched from current `phase-rs/phase` main. One phase, one worktree, one PR.
- `docs/ROADMAP.md` plan and verification loop. `docs/adr/` decisions. `docs/agents/` skill configuration.
  `tools/` scripts (baseline, fix-order, corpus checks). `phases/` per-phase charter entries as they are cut.
  `.scratch/` local tickets.
- Peer research assets currently being written to `E:\Howard\phase-workspace\wrangle\{corpus,m0}` move into this
  project when those peers finish.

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
