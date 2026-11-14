# How a phase's newly supported cards are attributed and receipted

Type: research
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:research

## Question

What exactly do the repository's tools give us to measure, per phase, which cards newly became supported, which were
corrected but still unsupported, and which changed unintentionally: `coverage-report`, `coverage-parse-diff`,
`oracle-gen`, `scripts/snapshot-regression.sh`, the hosted card-data job and its sticky parse comment? State the exact
commands and inputs, what each output field means, what it cannot show, and whether a phase's flips can be measured
locally before a PR is opened. The answer fixes the evidence a charter entry can promise.

## Answer

Resolved 2026-11-14 by a research subagent; findings on local branch `research/06-receipting` (commit 43091abd9b, not
pushed), file `parser-system/.scratch/wave1-charter/research/06-receipting.md`. Its line numbers are against an older
main (381dc910b9); I re-checked the two claims below against current main.

- The hosted sticky comment (from `coverage-parse-diff`) never says "card X became supported". It reports parse-tree
  changes and item-level support flips. Card-level flips (gained, engine regress, parser regress, oracle changed) come
  from `scripts/coverage-regression-check.sh`, which prints at most 10 gained names and "... N more" (checked: the
  `[:10]` slices in that script), so the full list must be kept from the local run.
- Both tools read only `coverage-data.json`. A card can become supported with an unchanged parse tree, because parse
  warnings feed `supported` but not the parse details. "Corrected but still unsupported" is not a bucket in any tool: it
  is assembled from the parse-diff clusters plus the head's `gap_details`. No tool attributes flips to one phase when
  several change at once.
- A phase's flips can be measured locally before a PR with the same binaries CI uses (`oracle-gen`, `coverage-report`,
  `coverage-parse-diff --json`, `coverage-regression-check.sh`) on base and head from one pinned `AtomicCards.json`
  and `GATED_SETS_AS_OF` (`.claude/skills/engine-implementer/executor.md:125-129`). The hosted baseline is keyed by an
  engine-source hash that excludes MTGJSON; the hosted parse-diff artifact lives three days and the comment truncates at
  25 named clusters, so the local run is the receipt.
- A charter entry can promise exact lists of newly supported, corrected-but-unsupported, changed-tree-but-supported and
  regressed cards, the net supported count, SHAs and input hashes, and "zero changes" via an equal engine-source hash.
  It cannot promise the hosted receipt for the exact pushed head before the PR exists.
- Consequence for the evidence bar: the card list in a charter is the local receipt, checked against the hosted one
  after the push. Phases that overlap in the same files cannot have their flips separated by any tool, which supports
  keeping concurrent PRs (cap of two) in different files.
- Not verified: nothing was run; the composed local command sequence is derived from source.
