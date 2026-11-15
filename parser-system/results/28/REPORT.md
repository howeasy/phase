# Ticket 28 report: probe and cut of the damage-event replacements (base 2e83200477, minto-4)
Did: built `oracle-gen` in new worktree `/storage/projects/parser-m0/wt/probe` (detached at the base, no edits/commit/push), parsed 34 candidate
cards and compared each parse with its Oracle text, then cut the unit into a charter entry.
Commands: `cargo build --profile tool --bin oracle-gen --features cli` (6m42s, log `/storage/projects/parser-m0/out/probe-build.log`);
`/storage/targets/parser-m0/tool/oracle-gen data --mtgjson data/mtgjson/AtomicCards.json --filter "$(cat results/28/work/names.txt)" --output results/28/work/probe-ast.json`;
`python3 -I results/28/work/make_premise.py <AtomicCards.json> results/28/premise-damage-event.md`. Full list in `probe.md`.
Headline: 34 probed: 24 real damage-event gaps, 2 census rows that parse right (Force Bubble, Nefarious Lich), 3 gap in another clause,
5 two defects or another class. Cut DE1 = 17 cards, 10 AST parse shapes, 8-10 counted scope paths (T2 not tripped); 7 real cards deferred to DE2.
Plain answer on the 15 floor: 17 clears 15 by 2 with no slack (14 without the three riskiest: Jeska, Lightning, Overblaze) and only if the limit of ten
counts AST shapes; counting clause wordings the cut is about 15 shapes and below 15 cards. Recommendation: charter DE1 only if the chief accepts that
reading; otherwise do not schedule it as a card-facing phase. The two right-parsing census rows belong to the census-release question.
Files (all under results/28/): probe.md, damage-event-entry.md, premise-damage-event.md, cut-log.md, map-line.md, work/ (names, AST dump, scripts).
Ticket 28: Answer appended, Status resolved. map.md not edited.
Not verified: that any fix makes a card supported (no implementation, no runtime test); open-PR overlap (no network; one `git fetch --dry-run` on
the hub clone printed nothing, which I did not need and should not have run); Jeska's "up to three targets" second defect; Lightning's duration handling;
rulings and text are MTGJSON 2026-11-02 (the baseline worktree has no AtomicCards.json; I copied the files from `/storage/projects/phase/data/mtgjson`
into the probe worktree, gitignored), coverage data 2026-11-14; Disciples of the Inferno is not in that file; the premise's 12 rulings are the first
matching per card by a keyword filter, not a judged selection; phase id DE1/DE2 and the roadmap ids R1/A1 in the deferrals are provisional.
DONE
