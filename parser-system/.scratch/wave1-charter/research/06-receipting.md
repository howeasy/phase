# Research 06: how a phase's card flips are attributed and receipted

Ticket: `.scratch/wave1-charter/issues/06-attributing-and-receipting-supported-cards.md`.

Source snapshot: the `phase-rs/phase` checkout at commit `381dc910b9` ("docs(security): use security@phase-rs.dev as
the only email contact (#10638)", committed 2026-11-04). Every `file:line` below is against that commit, read from the
files themselves. Nothing was built or run; see "Not verified". Paths are relative to the phase repository root.

## 1. The data model every tool shares

- `oracle-gen` writes `card-data.json`; `coverage-report` loads it and writes `coverage-data.json`
  (`crates/engine/src/bin/coverage_report.rs:284-312`). Every comparison tool below reads `coverage-data.json`.
- Per card face, `coverage-data.json` `.cards[]` is a `CardCoverageResult` (`crates/engine/src/game/coverage.rs:507-530`):
  - `card_name`: printed face name. Not unique (see Gaps).
  - `supported`: bool. See the definition below.
  - `gap_details[]`: `{handler, source_text, diagnoses}`. `handler` is `"Category:label"`, for example
    `Effect:unknown`, `Trigger:ChangesZone` (`coverage.rs:350-362`). `gap_count` is its length (`coverage.rs:518-519`).
  - `oracle_text`: the Oracle text of that face.
  - `parse_details[]`: the parse tree, a list of `ParsedItem` (`coverage.rs:290-318`): `category`
    (keyword/ability/trigger/static/replacement/cost, `coverage.rs:338-348`), `label`, `source_text`, per-item
    `supported`, `details` (key/value pairs), nested `children`, `diagnoses`, `gap`.
  - `printings`: set codes.
- Definition of card-level `supported`: it is `true` exactly when the merged gap list is empty
  (`coverage.rs:7265-7274`). The gap list is the union of: registry and handler checks over abilities, additional
  cost, triggers, keywords, statics and replacements; a subtype-lexicon check; resolver-feature checks; a shared
  graveyard-slot check; a silent-drop check (Oracle text consumed with no parse item); gaps read from the parse tree;
  and the card's `parse_warnings` (`coverage.rs:7199-7273`, `merge_coverage_gaps` at `coverage.rs:440-480`). So
  "supported" means "no gap found by the coverage analysis". It is not a runtime proof; that is a separate witness.
- `parse_details` is built by `build_parse_details(face, ...)` (`coverage.rs:5821`). It takes only the face and the
  registries. A search of `coverage.rs` shows `parse_warnings` is read only at `coverage.rs:7271` and `7306`
  (the analysis loop), never inside `build_parse_details`. So parse warnings change `supported` and `gap_details`
  but are not part of the parse tree.
- The summary also carries `total_cards`, `supported_cards`, `coverage_pct`, `coverage_by_format`, `coverage_by_set`,
  `top_gaps`, `gap_bundles`, `parse_warning_patterns`, and `diagnostics` (per-category warning counts)
  (`coverage.rs:627-654`).

## 2. Tool by tool

### 2.1 `oracle-gen` (the exporter)

- File: `crates/engine/src/bin/oracle_gen.rs`.
- Command line, as the repo runs it in CI (`.github/workflows/ci.yml:490`):
  `cargo run --profile tool --features cli --bin oracle-gen -- data/ --stats --names-out data/card-names.json > data/card-data.json`.
- Required input: `<data-dir>` containing `mtgjson/AtomicCards.json` (`oracle_gen.rs:1333-1339`), or `--mtgjson <path>`
  to point at a pinned file (`oracle_gen.rs:1264-1271`). `PHASE_DATA_DIR` is the fallback for the directory
  (`oracle_gen.rs:1333`). With `--features forge` and a Forge cardsfolder it also bridges Forge data
  (`oracle_gen.rs:1449-1458`; `scripts/gen-card-data.sh:143-148`).
- Other flags (`oracle_gen.rs:1262-1331`): `--output <path>`, `--names-out <path>`, `--sidecar-dir <dir>`,
  `--write-subtypes` (writes a tracked file; only `gen-card-data.sh` passes it, `oracle_gen.rs:1380-1414`; CI asserts
  the plain export leaves it alone, `ci.yml:499-519`), `--filter "name1|name2"`, `--parser-trace-pairs/--parser-trace-out`
  (`oracle_gen.rs:117-118`).
- `--filter`: keeps only cards whose lowercased first-face name contains one of the `|`-separated lowercased strings
  (`oracle_gen.rs:730-738`). This lets a card subset be exported quickly.
- Output: card-data JSON (the export) to stdout or `--output` (`oracle_gen.rs:1596-1617`). With `--stats` it prints to
  stderr `Total cards`, `Faces indexed`, `Cards with unimplemented effects`, and `Fully implemented: N/M (p%)`
  (`oracle_gen.rs:1646-1657`). That "unimplemented effects" count is the exporter's own crude measure, distinct from
  `coverage-report`'s `supported`.
- Release gate input: `GATED_SETS_AS_OF` (defaults to UTC today) decides which preview sets are gated out
  (`crates/engine/src/database/set_catalog.rs:68-72`, `set_gating.rs:10`; `scripts/gen-card-data.sh:26-29` pins it). Two
  exports made on different days with an unpinned date can differ in card population without any code change.
- Subcommands: `semantic-audit [<data-dir>]` (`oracle_gen.rs:1219-1222`, `1660-1730`), `rulings`, `set-list`, `decks`
  (`oracle_gen.rs:1224-1237`).
- Cannot show: anything about support. It emits the parse result only.

### 2.2 `coverage-report` (support per card)

- File: `crates/engine/src/bin/coverage_report.rs`.
- Command line: `cargo run --profile tool --features cli --bin coverage-report -- data/ --all > data/coverage-data.json`
  (`ci.yml:585`). Alias `cargo coverage` is `run --profile tool --bin coverage-report -- data/` (`.cargo/config.toml:10`),
  so it has no `--all` and no `--features cli`. `--all` is not parsed (the flag loop ignores unknown flags,
  `coverage_report.rs:236`), so it changes nothing.
- Required input: `<data-root>/card-data.json` (`coverage_report.rs:240-246, 284`); `PHASE_CARDS_PATH` is the fallback.
- Output: the JSON summary on stdout (`coverage_report.rs:347`), a human summary on stderr
  (`Coverage: S/T cards supported (p%)`, per-format lines, parse-warning categories, top gaps, `coverage_report.rs:384-510`).
  Fields are listed in section 1.
- Flags: `--brief`, `--write-stats <path>` (compact `{total_cards, supported_cards, coverage_pct, keyword_count, formats}`,
  `coverage_report.rs:350-367`), `--write-warning-patterns <path>`, `--audit` (silent-drop and resolver-feature
  audit to stderr, `coverage_report.rs:512-591`), `--min-global/--min-standard` thresholds, and a warning drilldown
  (`--warning-pattern|--warning-detector` with `--warning-category/--warning-limit/--warning-full`,
  `coverage_report.rs:328-344`; `scripts/gen-card-data.sh:393` uses `--all --brief --write-warning-patterns`).
- Cannot show: a delta. It reports one snapshot. Per-card ordering of `.cards` is not stable, because it comes from a
  hash map (`coverage_parse_diff.rs:323-333` says so).

### 2.3 `coverage-parse-diff` (structural parse delta between two snapshots)

- File: `crates/engine/src/bin/coverage_parse_diff.rs`.
- Command line (`coverage_parse_diff.rs:593-651`; as CI runs it, `ci.yml:660-663`):
  `coverage-parse-diff <baseline coverage-data.json> <head coverage-data.json> [--base-sha SHA] [--head-sha SHA] [--markdown OUT] [--json OUT] [--max-clusters N]`
  with `HEAD_SHA` env as the default head SHA (`coverage_parse_diff.rs:644`). Defaults: `--base-sha unknown`,
  `--max-clusters 25`; both SHA flags reject a missing, empty or `--`-prefixed value (`coverage_parse_diff.rs:607-618`).
  Without `--markdown` it prints Markdown to stdout (`coverage_parse_diff.rs:678-686`). Exit 2 on unreadable input.
- It is a pure function of the two files (`coverage_parse_diff.rs:11-13`). It reads only `card_name`, `oracle_text` and
  `parse_details` of each row (`coverage_parse_diff.rs:323-334`). It does not read card-level `supported`,
  `gap_details`, `gap_count` or `printings`.
- Algorithm (`coverage_parse_diff.rs:405-555`):
  1. Rows are grouped by ASCII-lowercased `card_name`; rows sharing a name are compared as separate cards.
  2. Within a group: pass 1 cancels rows with identical Oracle text and identical canonical parse multiset; pass 2
     pairs leftover rows by identical Oracle text and diffs their parse trees; pass 3 pairs rows with no Oracle-text
     counterpart and counts them in `oracle_changed` (errata or reprint, "not attributed to the PR");
     surplus rows become `added_cards` / `removed_cards`.
  3. A paired tree diff (`diff_level`, `diff_items`, `coverage_parse_diff.rs:145-284`) cancels items with identical
     canonical form (category, label, source_text, supported, sorted details, children) as a multiset, pairs residuals
     by (category, label, source_text), and emits changes of four kinds.
  4. Changes are clustered by the six-string signature (category, label, kind, detail key, templated before, templated
     after), with the card's own name templated to `~` (`coverage_parse_diff.rs:286-304, 316-318, 478-502`).
- Change kinds (`coverage_parse_diff.rs:44-79`): `field` (a detail key value changed or was added or removed, `∅`
  for absent), `added` (a parse item exists only in head), `removed` (only in base), `support` (a matched item's own
  `supported` flipped, rendered `unsupported` to `supported` or the reverse, `coverage_parse_diff.rs:729-743`).
- Markdown output (`coverage_parse_diff.rs:815-878`):
  - First line is the sticky marker `<!-- coverage-parse-diff -->`; second line `_Generated for head `<sha>`._`.
  - No change: `### Parse changes introduced by this PR` then `✓ No card-parse changes detected.`
  - Otherwise: `### Parse changes introduced by this PR · N card(s), M signature(s)  (baseline: main `<first 12 of base sha>`)`.
    `N` is `changed_cards`, one per changed row (`coverage_parse_diff.rs:337-343, 472`). `M` is the cluster count.
  - Sections in order Added, Removed, Modified fields, Support status. Each cluster line is
    `- **K cards** · <marker> <category>/<label> · <description>`, followed by `Affected (first 3): a, b, c (+n more)`.
    Only the first `--max-clusters` (25) clusters show names; the rest go to a `<details>` tail with no card names, at most
    200 of them (`coverage_parse_diff.rs:847-863`).
  - Footers: `_N card(s) had Oracle-text changes (errata/reprint) — excluded as non-parser._`, `_New cards in head: N._`,
    `_Cards only in baseline: N._`.
  - stderr note when names carry more than one row (`coverage_parse_diff.rs:657-666`).
- JSON output (`parse-diff.json`, `coverage_parse_diff.rs:880-935`): `{head_sha, base_sha, oracle_changed,
  added_cards[], removed_cards[], clusters[{category, label, kind, key, before, after, count, cards[]}]}`. `cards[]`
  here is the complete list of names per cluster, so it is the only output that names every affected card.
- What it can show: every card (row) whose parse tree changed, with the field-level change; item-level support flips;
  which cards were added or dropped from the population; how many rows were Oracle-text-changed and excluded.
- What it cannot show: see Gaps (it never states "card X became supported", never reports gap lists, never reports a
  `parse_warnings` change on its own).

### 2.4 `scripts/coverage-regression-check.sh` (card-level flips)

This is the tool that answers "which cards became supported", and it is separate from `coverage-parse-diff`.

- Command line (`scripts/coverage-regression-check.sh:29-34`, CI at `ci.yml:599-602`):
  `scripts/coverage-regression-check.sh <baseline path or https URL> <current coverage-data.json> [--fail-on-engine]`.
  `--self-test` runs its fixture suite. Needs `jq`, and `curl` for a URL. A missing baseline skips the check with exit 0
  (`coverage-regression-check.sh:87-100`).
- It joins cards by lowercased `card_name` and, for each card present in both snapshots whose `supported` differs, emits a
  bucket (`coverage-regression-check.sh:133-170`):
  - `gained`: `supported` false to true.
  - `engine_regress`: true to false, Oracle text unchanged, and the card gained a non-`ParseWarning:` gap handler that
    matches a handler that was supported in the baseline tree (`new_engine_lost`).
  - `parser_regress` ("coverage honesty"): true to false, Oracle text unchanged, no lost baseline handler (this is
    where new `ParseWarning:*` gaps land, and `Keyword:CumulativeUpkeep`).
  - `oracle_changed`: true to false with edited Oracle text.
- Printed (`coverage-regression-check.sh:183-222`): `Baseline supported`, `Current supported (net ±N)`, `Total cards`,
  then the five bucket headers with counts and name lists capped at 30 (engine) or 10 (others), then `... N more`.
  Cards absent from the baseline are skipped (`coverage-regression-check.sh:106-107`).
- Exit: 1 only for a non-empty `engine_regress` bucket with `--fail-on-engine`, or a diagnostic-count ratchet failure
  (`coverage-regression-check.sh:224-228, 230-361`). The diagnostics ratchet compares per-category warning counts
  (`.diagnostics`), tolerating increases up to the number of new cards, and separates "honesty-only" (parse tree
  unchanged) from "real_regress".
- Limits: the full per-card flip list is written to a temp file that is deleted on exit
  (`coverage-regression-check.sh:84-85, 171`), so only the capped names print. It does not say which clause fixed a
  card. A card going false to true does not appear in any bucket except `gained`; "corrected but still unsupported"
  is not a bucket here at all. Cards that are not in both snapshots are skipped.

### 2.5 `scripts/snapshot-regression.sh` (any-difference detector)

- Command line (`scripts/snapshot-regression.sh:5-8`): `cp client/public/card-data.json /tmp/card-data-before.json`
  before the change, then `./scripts/snapshot-regression.sh [before.json]`. After file is hard-coded to
  `client/public/card-data.json` (`snapshot-regression.sh:11`), which `scripts/gen-card-data.sh` writes
  (`gen-card-data.sh:14-15, 349`).
- Output: `diff <(jq -S . before) <(jq -S . after) | head -100` (`snapshot-regression.sh:25`). Empty diff prints
  `PASS: No regressions detected` and exits 0; otherwise `FAIL: Regressions detected:` plus up to 100 raw diff lines,
  exit 1 (`snapshot-regression.sh:27-34`).
- It compares the raw export, not coverage. It fails on every difference, intended or not, and the 100-line `head` cap hides
  everything past it. The ROADMAP records the same reading (`docs/ROADMAP.md:110-112` in the parser-system tree).
- Cannot show: which cards, what kind of change, supported or not. Its single useful verdict is a literal zero-difference
  "behaviour-preserving" check.

### 2.6 `scripts/gen-card-data.sh` (the local end-to-end generator)

- Command line: `./scripts/gen-card-data.sh` from the repo root. No arguments. Controls by environment:
  `PHASE_REFRESH_MTGJSON=1`, `MTGJSON_SKIP_REFRESH=1`, `GATED_SETS_AS_OF=YYYY-MM-DD`, `PHASE_FORGE_PATH`, `CARGO_TARGET_DIR`
  (`gen-card-data.sh:26-29, 36-46, 143-148, 232`).
- Does: download MTGJSON inputs (unless cached for the current UTC ISO week, `gen-card-data.sh:36-46`); build
  `tokens-gen oracle-gen coverage-report card-data-validate coverage-parse-diff` in one cargo invocation
  (`gen-card-data.sh:228-233`); regenerate and possibly rewrite tracked token and subtype catalogs
  (`gen-card-data.sh:239-306`); run `oracle-gen`, validate, promote `client/public/card-data.json` and `card-names.json`
  (`gen-card-data.sh:306-351`); run `coverage-report data --all --brief --write-warning-patterns` and write
  `client/public/coverage-data.json`, `coverage-summary.json`, `parser-warning-patterns.json`, copying
  `coverage-data.json` into `data/` (`gen-card-data.sh:392-414`); write `card-data-meta.json` with the commit and MTGJSON
  version (`gen-card-data.sh:420-436`); set-list and decks sidecars (`gen-card-data.sh:441-467`).
- Side effects to know before using it for measurement: it can rewrite tracked files under `crates/phase-ast/data/`
  (`known-tokens.toml`, `oracle-subtypes.json`, `mtgjson-vintage`, `gen-card-data.sh:259-323`), and it refreshes MTGJSON once a
  week unless told not to. Neither is a controlled, pinned comparison (the executor skill says the same,
  `.claude/skills/engine-implementer/executor.md:123`).
- It never runs `coverage-parse-diff`; it only builds it.

### 2.7 `cargo semantic-audit`

- Alias `run --profile tool --features cli --bin oracle-gen -- semantic-audit` (`.cargo/config.toml:14`).
  Reads `<data-dir>/card-data.json`, writes `data/semantic-audit.json` and `data/semantic-audit.md`, prints counts per
  finding category (`oracle_gen.rs:1660-1730`).
- Purpose: find cards that are supported but whose parse disagrees with their Oracle text (`ci.yml:688-691`). It is a
  silent-misparse detector for supported cards. In CI it runs only on push to main (`ci.yml:696-697`). It is not a delta tool; the
  contributor doc asks for "zero new findings for the card" (`docs/AI-CONTRIBUTOR.md:309`). Its finding schema was
  not read (see Not verified).

## 3. The hosted pipeline (what produces the PR receipt)

- CI job `card-data-gate` (`ci.yml:358-`): checkout with `fetch-depth: 2` so both parents of the synthetic PR merge commit
  exist (`ci.yml:367-370`); `oracle-gen` writes `data/card-data.json` (`ci.yml:489-490`, skipped on a cardgen cache hit,
  `ci.yml:488`); `card-data-validate` (`ci.yml:521-536`); `coverage-report` writes `data/coverage-data.json`
  (`ci.yml:572-586`); `coverage-regression-check.sh --fail-on-engine` against the published
  `https://data.phase-rs.dev/preview/coverage-data.json` (`ci.yml:588-602`; blocking on PRs and merge_group, informational on push to
  main); then "Parse-detail diff vs base baseline" (`ci.yml:604-672`).
- Parse-detail diff step, PR-only, `continue-on-error` (`ci.yml:623-624`):
  1. `scripts/parse-diff-base.sh "$HEAD_SHA"` returns the non-PR-head parent of the merge commit (`parse-diff-base.sh:10-23`);
     failure prints a "Baseline pending — no synthetic merge parent" body (`ci.yml:642-649`).
  2. It compares `scripts/engine-source-hash.sh` of the base and of HEAD; equal means "no parse change possible" and the step
     produces nothing (`ci.yml:650-657`). That hash covers `crates/engine/{src,data,build.rs,Cargo.toml}`,
     `crates/phase-ast/{src,data,build.rs,Cargo.toml}`, `crates/phase-parser/{src,Cargo.toml}` and `Cargo.lock`
     (`engine-source-hash.sh:34-48`). It does not include MTGJSON.
  3. Baseline fetch: `https://data.phase-rs.dev/parse-baselines/coverage-data-${BASE_HASH}.json` (`ci.yml:658-659`). If absent it
     writes `_Baseline pending for `<sha>` — this populates once main publishes its coverage snapshot (a few minutes after that commit landed)._`
     and never falls back to the lagging `preview/` snapshot (`ci.yml:664-671`).
  4. Otherwise it runs `coverage-parse-diff coverage-base.json data/coverage-data.json --base-sha "$BASE_SHA" --markdown parse-diff.md --json parse-diff.json`
     (`ci.yml:660-663`), with `HEAD_SHA` set to the PR head (`ci.yml:626`).
  5. It uploads `parse-diff.md`, `parse-diff.json`, `pr-number.txt` as artifact `parse-diff`, retention 3 days (`ci.yml:674-686`).
- Baselines are published only from main pushes, content-addressed by engine-source hash, immutable
  (`ci.yml:737-758`). The mutable preview copy is separate (`ci.yml:719-728`).
- Sticky comment: `.github/workflows/coverage-parse-diff-comment.yml`, triggered by `workflow_run` of "CI"
  (`coverage-parse-diff-comment.yml:18-21`), only for `pull_request` runs (`:41`). It downloads artifact `parse-diff`
  (`:43-53`), requires `pr-number.txt` and the marker `<!-- coverage-parse-diff -->` in `parse-diff.md` (`:61-88`),
  truncates the body to 60,000 characters with a pointer to `parse-diff.json` (`:90-95`), and edits the existing
  marker comment in place or creates it (`:97-118`). It never checks out PR code (`:4-16`). Artifact absent (engine
  source unchanged) means no comment (`:46-48`).
- The comment is produced by `crates/engine/src/bin/coverage_parse_diff.rs` `render_markdown`; its fields are in 2.3. The
  regression check's `GAINED`/`REGRESSED` buckets (2.4) appear only in the CI log of the `card-data-gate` job, not in the
  comment.
- `scripts/pr_review.py` classifies the sticky body: marker as first line, the substring `signature(s)` means
  `real_changes` (`coverage_parse_diff.rs:1198-1206`; `scripts/pr_review.py:226-228, 3114-3131`).
- Required PR body fields: `## Claimed parse impact`, default `None.`, with the comment "List exact card names only when
  the parse-diff changes cards" (`.github/PULL_REQUEST_TEMPLATE.md:64-67`; `docs/AI-CONTRIBUTOR.md:398-400`).
  `docs/AI-CONTRIBUTOR.md` section 6 requires `cargo coverage` ("card is supported: true, gap_count: 0 — and no other card
  regressed") and `cargo semantic-audit` ("zero new findings") (`docs/AI-CONTRIBUTOR.md:307-309`). Section 5 requires the
  final review head and Gate A to name the PR's exact head (`docs/AI-CONTRIBUTOR.md:274`).

## 4. The local, pre-PR procedure the repo itself prescribes

`.claude/skills/engine-implementer/executor.md:125-129` ("Measurement-only mode: parser evidence"):

1. In the detached base worktree and the detached candidate worktree, run `scripts/engine-source-hash.sh` for each SHA,
   and diff `Cargo.toml .cargo/config.toml rust-toolchain.toml scripts/engine-source-hash.sh` between them. Equal hashes with an
   empty diff mean no parse-affecting change: report that, run no parser tool.
2. Otherwise pin one read-only `AtomicCards.json` and use it for both sides.
3. For each side, in its own detached worktree and `CARGO_TARGET_DIR`:
   `CARGO_INCREMENTAL=0 cargo build --profile tool --features cli --bin oracle-gen --bin coverage-report --bin coverage-parse-diff`,
   then run that side's `oracle-gen` and `coverage-report`.
4. Run the base-built comparator with `--base-sha "$BASE_SHA" --head-sha "$CANDIDATE_SHA"` and "report what the comparator found".

`gen-card-data.sh` and `cargo coverage` are explicitly "never fresh candidate measurement evidence"
(`executor.md:123`). After a merge with upstream, re-measure against the fetched upstream commit and reuse earlier
evidence only when both the committed head and comparison base match (`.claude/skills/engine-implementer/pr-handoff.md:11`).

Concrete per-side command sequence that follows from the files read (composed, not run; paths are placeholders):

```
# once
AC=/path/to/pinned/mtgjson/AtomicCards.json         # same file for both sides
export GATED_SETS_AS_OF=YYYY-MM-DD                  # same date for both sides (set_catalog.rs:68-72)
# per side S in {base,head}, in that side's detached worktree with its own CARGO_TARGET_DIR
CARGO_INCREMENTAL=0 cargo build --profile tool --features cli --bin oracle-gen --bin coverage-report --bin coverage-parse-diff
mkdir -p out-S
$TARGET/tool/oracle-gen out-S --mtgjson "$AC" --output out-S/card-data.json      # oracle_gen.rs:1264-1286
$TARGET/tool/coverage-report out-S > out-S/coverage-data.json                    # reads out-S/card-data.json, coverage_report.rs:284
# then
$BASE_TARGET/tool/coverage-parse-diff out-base/coverage-data.json out-head/coverage-data.json \
   --base-sha $BASE_SHA --head-sha $HEAD_SHA --markdown parse-diff.md --json parse-diff.json
scripts/coverage-regression-check.sh out-base/coverage-data.json out-head/coverage-data.json   # card-level buckets
```

`oracle-gen` needs `<data-dir>` or `--mtgjson` (`oracle_gen.rs:1335-1339`); with `--mtgjson` and an empty `data-dir` argument
this is the form implied, but the exact invocation must be proved on a host (see Not verified). The target directory
layout `tool/` follows `gen-card-data.sh:232`.

The fastest sound local answer to "which cards flipped" is therefore the pair (`coverage-parse-diff --json`,
`coverage-regression-check.sh`) over two `coverage-data.json` files from the same pinned input. It does not need a PR, the
network (once the pinned file is in hand) or the hosted baseline. The hosted baseline would be a convenience only: it is
a main snapshot keyed by engine-source hash, fetched from `data.phase-rs.dev` (`ci.yml:658`), and it is built with
whatever MTGJSON cache that main run had.

## 5. What a charter entry can promise

Each item is stated at the strength the tools support.

1. Newly supported cards, as an exact list. Source: the `gained` bucket of `coverage-regression-check.sh`
   (`coverage-regression-check.sh:167`), computed over two `coverage-data.json` produced from one pinned MTGJSON file by the
   branch-point SHA and the candidate SHA. The list must be re-derived with `jq` from the two files, because the script prints
   at most 10 names (`coverage-regression-check.sh:217-221`). Honest definition: card-level `supported` false to true under the
   coverage analysis (section 1), by `card_name` (lowercased).
2. The same list, shown as parse-tree evidence: for each such card, the `parse-diff.json` clusters that name it
   (`added`, `field`, `support`, `removed`), which establishes what changed in its tree.
3. Corrected but still unsupported cards: those that appear in a `parse-diff.json` cluster, are `supported: false` in the head file,
   and are not in `gained`. Their remaining gap is read from `gap_details[].handler` and `source_text` in the head
   `coverage-data.json` (`coverage.rs:352-362`). This is derivable; no tool prints it directly (see Gaps).
4. Supported before and after with a changed tree: those that appear in a `parse-diff.json` cluster and are `supported: true` in both
   files. These are exactly the cards the maintainer reads the receipt for ("cards the PR did not mean to change", ROADMAP
   `docs/ROADMAP.md:114-117` in the parser-system tree). Each needs a justification and a runtime witness.
5. Regressions: the `engine_regress`, `parser_regress` and `oracle_changed` buckets of `coverage-regression-check.sh`, plus
   `removed` clusters in `parse-diff.json`. A charter can promise "zero `engine_regress`" because CI blocks on it
   (`ci.yml:588-602`, `coverage-regression-check.sh:224-228`), and can promise that any honest demotion
   (`parser_regress`) is listed by name.
6. A zero-change claim for a behaviour-preserving phase: the hosted sticky reading `✓ No card-parse changes detected.`
   for the exact head SHA (`coverage_parse_diff.rs:833-837`, `:832`), or equal `engine-source-hash` values (`executor.md:127`). The
   literal byte-identity check is `snapshot-regression.sh` returning PASS (`snapshot-regression.sh:27-30`) on the same pinned input.
7. Net count: `supported_cards` and `coverage_pct` before and after, from the same two files (`coverage_report.rs:384-388`,
   `coverage-regression-check.sh:183-187`). Report them as arithmetic over the pinned input, never as a project-wide number
   (it ages; `CLAUDE.md` rule).
8. Provenance every claim must carry: base SHA, head SHA, the SHA-256 of the pinned `AtomicCards.json`, the
   `GATED_SETS_AS_OF` date, and the tool-profile build. The comparator already stamps both SHAs into both outputs
   (`coverage_parse_diff.rs:832, 838-845, 887-888`).
9. The local result can be produced before any PR exists, on the head the phase will push, with the same binaries the hosted job uses
   (`ci.yml:585, 660`). What a pre-PR local run cannot promise is the hosted receipt itself for the exact pushed head: that depends on
   a published baseline for the merge base's engine-source hash (`ci.yml:658-671`) and on the weekly MTGJSON cache
   (`ci.yml:389-418`). A charter should promise "the local figures match the hosted receipt after the final upstream sync",
   which is checkable only after the PR exists.

## 6. Gaps

1. No tool prints "card X became supported" inside the parse comment. `coverage-parse-diff` ignores card-level `supported` and
   `gap_details` (`coverage_parse_diff.rs:323-334`); it only reports item-level support flips. A card newly supported
   because one item flipped shows as a `support` cluster plus whatever else changed, never as a card verdict.
2. A card can flip `supported` with an unchanged parse tree, and the hosted comment will show nothing for it. The flip comes from a
   source `parse_details` does not contain: `parse_warnings` is not read by `build_parse_details`, but does feed `supported`
   (section 1; `coverage.rs:7268-7273`). Then only `coverage-regression-check.sh` (card-level `supported`) and the
   diagnostics ratchet (`coverage-regression-check.sh:248-336`) notice. Conversely, a parse tree can change with no verdict
   change, which is the "supported before and after" bucket. The two tools answer different questions and a receipt needs both.
3. No bucket for "corrected but still unsupported". Nothing joins a parse-tree change with a card that stays unsupported; it
   has to be assembled from `parse-diff.json` and the head `gap_details`. Whether a card is "corrected" (parse now right) versus
   merely "changed" is a human judgement; the tools only show change.
4. No attribution to a single phase when several land together. Both hosted and local flows diff exactly two snapshots
   (`coverage_parse_diff.rs:11-13`; `ci.yml:604-617`). Hosted attribution holds only because the baseline is the merge commit's
   own main parent and PRs are one change each. Two charter phases merged in one branch, or a rebase over other main merges
   without re-measuring, cannot be separated by these tools. Mitigation is procedural: one phase, one worktree, one PR
   (`CLAUDE.md`), and measure each phase's head against its own fetched-upstream base (`pr-handoff.md:11`).
   For two phases that overlap in cards, only a third measurement (each phase alone, then both) separates them.
5. Duplicate names. `card_name` is not unique: the tool's own comment records 30 names with two rows each as measured on
   2026-08-08 (`coverage_parse_diff.rs:371-373`). `coverage-parse-diff` handles this (`coverage_parse_diff.rs:405-523`). The
   regression script does not: `from_entries` keyed by lowercased name keeps the last row of a duplicate pair
   (`coverage-regression-check.sh:135`), and the diagnostics ratchet likewise keys by `card_name` (`:270-272`). A flip on the first
   row of a duplicate name can be hidden.
6. Cards are matched by name only. A card whose name changed, or a face split, appears as `added` plus `removed`
   rather than as one change (`coverage_parse_diff.rs:424-431, 525-531`). Rows with no Oracle-text counterpart are
   excluded as errata (`coverage_parse_diff.rs:505-523`), which is correct for MTGJSON refreshes and wrong if a phase itself
   changes how text is read before parsing; such a change would be reported as "oracle changed", not as a parse change.
7. Input drift is not controlled by the hosted pipeline. The engine-source hash that keys baselines excludes MTGJSON
   (`engine-source-hash.sh:34-48`), the weekly cache key changes every ISO week (`ci.yml:385-404`), and `GATED_SETS_AS_OF` defaults
   to today. A baseline and a head built in different weeks differ by MTGJSON changes; the tool absorbs Oracle-text changes
   into `oracle_changed` and added/removed counts but cannot attribute them. Locally this is controllable by pinning (section 4).
8. Output truncation. The sticky shows names for 25 clusters and counts only after that; at most 200 more clusters are listed
   without names; the body is cut at 60,000 characters (`coverage_parse_diff.rs:847-863`; `coverage-parse-diff-comment.yml:90-95`). The
   complete per-cluster card lists exist only in the `parse-diff.json` artifact, whose retention is 3 days (`ci.yml:674-682`).
   A receipt must be saved from a local run, not from the comment.
9. `coverage-regression-check.sh` prints at most 10 `gained` names and discards the full list (`coverage-regression-check.sh:217-221, 84-85, 171`).
10. `snapshot-regression.sh` has no signal beyond "any difference" and prints only 100 lines (`snapshot-regression.sh:25`).
11. "Supported" is a static coverage verdict, not a behavioural one: it does not execute the card. Runtime tests remain the only
    behavioural evidence (`docs/ROADMAP.md:114-117`). `cargo semantic-audit` partly covers misparses of supported
    cards, but only as findings, not a flip count.
12. Coverage counts are over the MTGJSON face index, not over distinct playable cards; a card with two faces may be two rows, and
    `total_cards` counts rows (`coverage.rs:7337-7338`). A charter must say "rows" or "faces", not "cards", unless it
    dedupes.

## 7. Not verified

- Nothing was executed: no cargo, no jq, no scripts. All behaviour above is read from source. In particular I did not run
  `coverage-parse-diff` on any pair of files, so the exact rendered text of a real receipt is taken from the render functions and
  their tests, not from a real run.
- The composed local command sequence in section 4 is derived, not tested. Open points: whether `oracle-gen <dir> --mtgjson <path> --output <file>`
  also needs the data dir to exist; whether `oracle-gen` writes other files into the tracked tree when run in a detached worktree
  with the `forge` feature absent; the exact `target` subdirectory for `--profile tool` (`gen-card-data.sh:232` says `${CARGO_TARGET_DIR:-target}/tool`).
- `oracle-gen --filter` is described from `oracle_gen.rs:730-738` only. Whether a filtered export gives card-for-card identical
  parse trees to the full export (for example tokens or card-linked data that depend on other cards) was not checked.
- The `cargo semantic-audit` finding categories and schema (`audit_semantic`, `format_semantic_audit_markdown`) were not read.
- `.github/workflows/refresh-card-data.yml`, `scripts/coverage-history.sh` and `scripts/parser_gap_analyzer.rs`/`parser-gaps` were not
  read for this note; they might offer additional history or gap views.
- I did not read `scripts/pr_review.py` beyond the marker classification lines, so what it does with `real_changes` is unknown.
- Hosted-side facts (that R2 baselines exist for every main commit, that retention is as intended, that the comment appears
  on the exact head) are claims from workflow text, not observations. No network access was used.
- The source snapshot is commit `381dc910b9` of 2026-11-04; `main` moves, so line numbers will drift. The `docs/ROADMAP.md`
  line references are to the parser-system worktree copy, which was read at section 3 only.
