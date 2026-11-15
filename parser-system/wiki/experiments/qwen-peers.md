# Qwen peers on corpus work

On 2026-11-14 the user opened three local OMP peers on Qwen3.8-Flash-Next and said to give them as much work as they can
do, with unlimited tokens. They were given only durable work (card text and rules text): per family a selector, phrase
inventory, gold set, rules text and README, from `wrangle/m0/CORPUS-BRIEF.md`; wave 2 (cross-validation, per-clause tags,
rulings, extra families) from `wrangle/m0/WAVE2-BRIEF.md`. The user said to ignore GLM 5.3 Flash for now and judge Qwen
on its own, and that if Qwen cannot be trusted the work stops and goes to other models.

Stop rules set by Claude on 2026-11-14: a fabricated fact in a 25-item spot check; recall or precision under 80% on an
independent 40-clause sample after a correction note; under 75% blind cross-validation agreement; a broken hard rule.

Checked by Claude on 2026-11-14 for all three peers' wave 1 (details in `wrangle/m0/QWEN-LOG.md` on the PC): selectors run
unchanged on both data files, every reported count reproduces, every quoted rule number exists in the rules file, no
fabricated fact found. Not met: an independent recall measure (all gold sets score 100% by construction), the 10% match-rate
cap (qualifiers matched 52% of cards, clauses about half). Peer c reported that another peer overwrote a shared
`scripts/common.py`. No stop rule had fired at the time of writing; wave 2 had not reported.

Ticket 03 (`.scratch/wave1-charter/issues/03-*.md`) judges and adopts the output.

Outcome, 2026-11-14 20:30 (superseding the "no stop rule had fired at the time of writing" line above): all three peers
reported wave 2. The chief recomputed the blind cross-validation from the label files: a on b 58/60 and 60/60, b on c 60/60
and 59/60, c on a 56/60, 60/60 and 59/60; 412 of 420 labels agree (98%). The cross-validation found real label errors and a
comma-window truncation in peer a's families; peer b redid its families after the correction note. No stop rule fired. The
output was adopted into the project home as `corpus/` (187 files): use inventories, verified rule texts, verbatim rulings
digests, tags and gold sets (known mislabels flagged); do not use the selectors to define pools. Confirmed guidance is in the
memory note `qwen-peers-guidance`.
