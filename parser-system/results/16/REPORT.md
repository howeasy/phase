# Ticket 16: census row audit, reader A (blind)
Base `2e83200477`. Rows: `crates/phase-ast/data/confirmed-misparses.toml` in `/storage/projects/parser-m0/wt/baseline`
(2,998 distinct keys); all 100 sampled keys found in `out/card-data.json`. Did not read ticket 17 or `results/17/`.
No parser, build or test run; no rows edited.
## Result (labels in `results/16/labels.json`, 100 entries)
- PARSE-WRONG 79, PARSE-RIGHT 14, UNSURE 7.
- Rate PARSE-RIGHT = 14/100 = 14.0%, Wilson 95% interval 8.5% to 22.1%.
- If every UNSURE were right: 21/100 = 21%, Wilson 14.2% to 30.0% (upper bound on "row is wrong").
- About 1 row in 7 is wrong (interval 1 in 12 to 1 in 5); the header's 82.6% confirmation is consistent (79% WRONG here).
- Extrapolated to the 2,951 row-only single-gap cards: about 413 (251 to 652). Not measured on that subset.
## Per class (n / RIGHT / WRONG / UNSURE)
dropped_qualifier 20/1/19/0; missing_effect 19/1/18/0; wrong_object 18/3/13/2; target_wrong 10/1/6/3; condition_wrong 9/1/7/1;
wrong_count 5/1/4/0; wrong_duration 5/0/4/1; wrong_player 5/3/2/0; wrong_zone 3/1/2/0; extra_effect 2/0/2/0;
trigger_wrong 2/1/1/0; cost_wrong 1/0/1/0; other 1/1/0/0. Classes with n under 10 carry no rate.
## PARSE-RIGHT keys (14)
bouncer's beatdown; archghoul of thraben; arm with aether; toph, greatest earthbender; forerunner of the empire; the war doctor;
entangler; knight of dawn's light; venser, fervent forger; nine-ringed bo; lightning, army of one; lost days; flare of malice;
ral, crackling wit.
UNSURE (7, what settles each is in `labels.json`): river song's diary; orah, skyclave hierophant; quiet contemplation;
eriette's whisper; rise of the witch-king; living lectern; sylvan smite.
## Method
Sampled with `tomllib` + `random.Random(20261114).sample(keys,100)`; dossier = Oracle text, cited clauses and the
`abilities`/`triggers`/`static_abilities`/`replacements` trees of `out/card-data.json` (scripts in `/tmp/p16*`, not kept).
Only cited clauses judged. Ambiguous field bindings were settled by reading baseline engine source (read-only):
`add_target_replacement.rs` (target `Any` = declared targets; Player target covers their permanents: 4 RIGHT rows),
`create_emblem.rs` (adds Command zone), `replacement.rs` (GainLife default player = source controller),
`put_on_top_or_bottom.rs` (default chooser owner), `layers.rs` (`RecipientHasCounters` reads the affected creature: WRONG).
## Not verified
- Labels are one reader's reading of trees, not runtime behaviour. No card was run; "RIGHT" means the tree carries the
  clause's elements, not that play is correct.
- My first dossier renderer dropped nested all-null objects and zero values; I re-rendered with a fixed one and diffed all
  100: only entangler changed meaning (moved from WRONG to RIGHT). Labels use the fixed view.
- Shuffle-after-search rows (sorin's guide, the first doctor, sanctum of all) are PARSE-WRONG because the tree shows an
  unconditional Shuffle; I did not check whether the engine skips it when only the graveyard is searched.
- The 2,951 and 6,204 figures in the ticket were not re-measured. Agreement with reader B not known.
DONE
