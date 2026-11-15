# Pilot: runtime tests for the four census rows both readers call parse-right

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

Two blind readers (tickets 16 and 17) each labelled the same 100 census rows; they agreed on only four rows being
`PARSE-RIGHT`: **arm with aether**, **entangler**, **lost days**, **ral, crackling wit**. Their judgement rests on rendered
parse trees only. Does the engine actually behave as each card's cited clause says? Write and run a runtime test per card.

Build and run are allowed for this ticket, on this host only, in a new worktree
`/storage/projects/parser-m0/wt/census-pilot` created from the baseline commit (`git -C /storage/projects/parser-m0/phase
worktree add --detach /storage/projects/parser-m0/wt/census-pilot $(cut -d' ' -f1 out/BASE_SHA.txt)`), with
`CARGO_TARGET_DIR=/storage/targets/parser-m0`, `CARGO_INCREMENTAL=0`, `PATH=$HOME/.local/bin:$HOME/.cargo/bin:$PATH`, and
`nohup` plus a log file for long commands (the cargo wrapper may queue; a cold build can take many minutes: wait). Read the
repo's test guidance first: `.claude/skills/card-test/SKILL.md` and `.claude/skills/project-reference/SKILL.md` in that
worktree (they are not loaded for you). For each card: take its Oracle text and the cited clause from the census row
(`crates/phase-ast/data/confirmed-misparses.toml`), write a test through the public pipeline (real actions on a real game
state, printed card text from the repo's card data, an assertion that fails if the behaviour is wrong) as a NEW file in that
worktree, run it, and record what it asserts and the result. If a card cannot be tested (it needs a mechanic the harness lacks),
say why. Do not modify any existing file, do not commit, do not push, do not touch other worktrees or the fleet lanes, and stop
after 90 minutes of wall time whatever the state, reporting what finished.

Write `results/23/REPORT.md` (the standard report) with, per card: the cited clause, the test file and what it asserts, the
exact command, pass or fail, and your reading of whether the card's behaviour matches its Oracle text. The new test files stay
in the worktree for inspection; copy them to `results/23/tests/` as well.

## Answer

All four cards behave as their Oracle text says in runtime tests at base 2e83200477: 6 tests in the new
`crates/engine/tests/census_pilot.rs` (worktree `wt/census-pilot`; copy in `results/23/tests/`), all pass. So the
readers' PARSE-RIGHT labels hold at runtime for arm with aether, entangler, lost days and ral, crackling wit. Details,
command and limits (no revert check, hand-added Enchant keyword, Ral at loyalty 10) are in `results/23/REPORT.md`.
