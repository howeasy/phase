# In-flight PRs on the same seams, 2026-11-14

On 2026-11-14 a research subagent read nine open PRs in phase-rs/phase (the user's 10636, 10637, 10574; community 8828,
10740, 10752, 10540, 10477, 10473). All were open with changes requested; 10637, 8828, 10477, 10473 conflicted with main;
10540 and 8828 had failing CI. Findings are on the local branch `research/07-in-flight-prs` (file
`parser-system/.scratch/wave1-charter/research/07-in-flight-prs.md`); the answer is in ticket 07.

Claude re-checked one claim on 2026-11-14 against the full diffs: neither 10636 nor 10637 contains `resolve_it_pronoun` or
`resolve_pronoun_target`; 10637 contains `parse_type_phrase_folding` once (in `oracle_target.rs`). Earlier statements that
these PRs "mention the same functions" had come from PR text. N7a/N7b must follow 10637 and 10477; N1 to N3 collide with
10752, 10740 and 10477 in `oracle_target.rs`; R2 and R6 overlap four engine PRs in `zone_pipeline.rs` and `effects/mod.rs`.
The snapshot ages hourly; re-run before use.

Receipting research (ticket 06, branch `research/06-receipting`): the hosted comment does not list newly supported cards;
`scripts/coverage-regression-check.sh` prints at most 10 gained names (checked at `2e83200477`); the local run is the receipt.
