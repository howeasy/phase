# Check the replacement amount-modifier family

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

The R3 reality check (ticket 20, `results/20/REPORT.md`) found a family of 34 single-gap cards with no roadmap entry of its
own: replacement effects that modify an amount with arithmetic ("that many plus one", "twice that many", "that much damage
plus 1", "an additional ..."; Winding Constrictor, Leyline of Hope, Sulfuric Vapors, Doc Samson were named). The roadmap's X4
is "instead" overrides, not amount arithmetic. Is this a real class, and how big is it?

Method: read ticket 20's report and the scripts in `results/20/work/`; parsed output is `out/card-data.json`, gap clauses and
handlers `out/coverage-data.json`, census clauses in `/storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml`.
(1) Define the family precisely and select ALL unsupported cards in it (not only single-gap), with the selector written to
`tools/` as `amount_modifier_pool.py`. (2) Bucket the single-gap cards: (a) a real gap in reading the amount arithmetic
(split by modification kind: plus N, times N, an additional, replace with; each kind a candidate unit); (b) already parsed
correctly (census row only); (c) another roadmap entry's gap (name it); (d) other. (3) Find how SUPPORTED cards with similar
wording parse (for example Hardened Scales, Doubling Season and Corpsejack Menace if supported) and which engine mechanism
carries them (`ReplacementDefinition`, `ReplacementEvent`, quantity modification in `engine/src/game/`), so the units can say
what existing authority they extend. (4) Per unit: counted scope paths by reading (no compiler), whether it clears 15
single-gap cards, the seams by name (not line numbers), and which open PRs in ticket 07's answer overlap them.
Write `results/25/REPORT.md` (the standard report) and scripts in `results/25/work/`. No builds. List what you could not verify.

## Answer

Resolved 2026-11-14 at base 2e83200477 (reading only, no parser run). Report: `results/25/REPORT.md`.
- Selector `tools/amount_modifier_pool.py`: 80 unsupported cards, 70 single-gap (ticket 20's 34 was too narrow).
- The arithmetic engine exists (`QuantityModification`, `DamageModification`, 144 supported cards use it). Of 70: 42 real gaps (13 are
  dropped/widened qualifiers, 29 unparsed), 13 already parse right (census rows only, including the gain-life "wrong_player" rows),
  2 other entries, 13 whose gap is another clause.
- Only candidate unit: damage-event replacements, 21 single-gap cards, mixed kinds, about 5 paths, one engine variant (Half); other
  event groups are 9 or fewer. Not a 15+ unit by modification kind. Not verified: parser behaviour, open-PR overlap, about 10 unsure labels.
