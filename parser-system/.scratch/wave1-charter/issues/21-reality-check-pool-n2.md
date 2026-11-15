# Reality-check the pool of N2

Type: task
Mode: AFK
Status: resolved
Blocked by: none
Label: wayfinder:task

## Question

Roadmap entry **N2** (zone and source qualifiers: "from a graveyard", "in an opponent's graveyard", "from among them",
"that was put there this turn"; see `docs/ROADMAP.md`) has a pool of 118 single-gap cards in `results/04/pools.json`. It was
left out of wave 1 because open PRs 10740 and 10477 edit the same functions (`parse_zone_suffix_nom`, `ZoneQual`). The pool
checks of tickets 11 to 15 showed that such pools are mostly something else (for N1, 61 of 162 cards already parsed and 59
belonged to other entries). Repeat the check for N2.

Method: read `results/08/cut-log.md` and one finished check (`results/13/REPORT.md` and `results/13/work/`) and adapt them;
parsed output is `out/card-data.json`, gap clauses and handlers are in `out/coverage-data.json`, census clauses in
`/storage/projects/parser-m0/wt/baseline/crates/phase-ast/data/confirmed-misparses.toml`. Bucket every single-gap card of the
pool into: (a) a real gap reading a zone or source qualifier (split by qualifier kind: possessed zone, "from among",
"put there this turn", multi-zone list, others; each kind a candidate unit); (b) the qualifier is already present in the
parsed card (census row only); (c) another roadmap entry's gap (name it; R4 owns possessed-zone owner binding); (d) other.
For the units: counted scope paths by reading (no compiler), whether the largest unit clears 15 single-gap cards, and what
the open PRs in ticket 07's answer already fix (do not re-derive them; cite that ticket). Seams by name, not line numbers.
Write `results/21/REPORT.md` (the standard report) and scripts in `results/21/work/`. No builds. Do not edit other entries'
files or tickets. List what you could not verify.

## Answer

At base 2e83200477 the 118 single-gap N2 cards bucket as (a) real zone/source qualifier gap 25, (b) already in parse (census row only) 35,
(c) other entries 28 (C4a choose frame 16, P-track conditions 9, C5 3), (d) other 30 (16 per-type pick counts "a creature card and/or a land card from among them",
11 with another qualifier, 3 counter/random frames). (a) by kind: put-there-this-turn 6, exiled-with 6, from-among no marker 5, source qualifier 3, possessed
zone 5 (mostly self-zone, 2 R4). Largest unit 6; no unit reaches 15 and all of (a) is 25 only as a five-kind mix. Heuristic, no parser run.
Files: `results/21/REPORT.md`, `results/21/work/` (`bucket.py`, `bucket.json`, `units.txt`, `clauses.txt`). Not verified: see report.
