# Judge the Qwen corpus output and adopt what holds

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

When the three Qwen peers finish, score each family against the rubric and stop rules in
`wrangle/m0/QWEN-LOG.md` (re-run selectors on both data files, recompute precision on an independent sample, read 25
gold labels, grep every rule number and its text, recount top inventory items, check the wave-2 cross-validation).
Adopt the families that hold into this project's `corpus/` folder, and record which ones were rejected and why. If a
stop rule fires, record that Qwen is out for this kind of work.

## Answer

Resolved 2026-11-14 by the chief, from the checks recorded in `wrangle/m0/QWEN-LOG.md` on the PC. The Qwen3.8-Flash-Next
peers' output is adopted into `corpus/` in this folder (copied 2026-11-14, 187 files, 60 MB, without caches).

Evidence. For every family the chief re-ran the selector on both data files and every reported count reproduced; every
quoted rule number exists as a rule line in `MagicCompRules.txt`; gold clauses are in the card text; no fabricated fact was
found. Blind cross-validation, each peer labelling another peer's families before opening its gold, recomputed by the chief
from the label files: peer a on b 58/60 and 60/60; peer b on c 60/60 and 59/60; peer c on a 56/60, 60/60 and 59/60, so
412 of 420 labels agree (98%). No stop rule fired: no fabricated fact, agreement far above 75%, no hard rule broken (one
shared helper file was overwritten between peers, reported by a peer itself).

What was weak, all disclosed or found by the cross-validation itself: every gold set scores exactly 100% because the
selector produced its positives (self-consistency, not recall); the first negatives were easy; the qualifiers and clauses
families match about half of all cards, so they are inventories of wordings, not pools; cross-validation found real label
errors (conditions gold: Acererak and Browbeat; the referents "on it" convention; the perpetual colour bucket) and a
comma-window truncation that misfiles history triggers. Peer b redid its families after the correction note.

Adoption rules. Use the inventories, the verified rule texts (`cr.md`), the verbatim rulings digests, the tags (text only) and
the gold sets with the mislabels above flagged. Do NOT use a corpus selector to define a pool or a phase's class: pools come
from `tools/pools.py` over the coverage data and are re-measured at each phase's start. Verdict on the model: reliable for
mechanical text and rules work and for blind labelling; weak at drawing family boundaries and at measuring its own recall, so
keep judgement work (cuts, seams, ranking) with the other models and keep cross-validation between peers.
