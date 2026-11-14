# In-flight PRs that touch the same seams

Type: research
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:research

## Question

For the user's open PRs 10636, 10637 and 10574, and the community parser PRs 8828, 10740, 10752, 10540, 10477 and
10473 in `phase-rs/phase`: what is each one's current state, which parser and engine files and functions does it
change, and which roadmap entries (see `docs/ROADMAP.md`) would it overlap? Read-only: no comments, no pushes.

## Answer

Resolved 2026-11-14 by a research subagent; findings on local branch `research/07-in-flight-prs` (not pushed), file
`parser-system/.scratch/wave1-charter/research/07-in-flight-prs.md`. The snapshot ages hourly.

- All nine PRs are open with changes requested; 10637, 8828, 10477 and 10473 conflict with main; 10540 and 8828 have
  failing CI. 8828 still uses the old `crates/engine/src/parser/` paths, so it is stale.
- Checked by me against the full diffs of 10636 and 10637: neither contains `resolve_it_pronoun` or
  `resolve_pronoun_target`, so R1 is not blocked by them at the function level (the earlier claim came from PR text,
  not diffs). 10637 does edit `parse_type_phrase_folding_unbound` in `oracle_target.rs`, as does 10477: N7a and N7b
  must follow both.
- N1, N2 and N3 share `oracle_target.rs` with 10752, 10740 and 10477 (`parse_named_filter_terminator`,
  `parse_zone_suffix_nom`, `ZoneQual`) and those PRs already carry part of that work: re-measure those pools after
  they merge.
- R2 and R6 engine work overlaps 10636, 10637, 10574 and 10540 in `zone_pipeline.rs` and `effects/mod.rs`
  (`settle_forwarded_zone_result`, `resolve_chain_body`, `drain_pending_change_zone_iteration`). C7 overlaps 10540
  (`reveal_until.rs`, `try_parse_reveal_until`).
- No in-flight PR touches C2, C3, C4, C6, X1 to X4, A1, A2, N4 to N6, P2, P4, P5, R3 or R5 (the first four checked by
  grep of function names, the rest by file name only).
- Not verified: review bodies, whether CONFLICTING is against the current main, function lists beyond hunk headers.
