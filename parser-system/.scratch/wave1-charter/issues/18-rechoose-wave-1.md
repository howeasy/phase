# Re-choose wave 1 from the checked pools

Type: grilling
Mode: HITL
Status: resolved
Blocked by: 24, 25
Label: wayfinder:grilling

## Question

The six phases chosen from the raw pools (N1, R4, C5, N4, Q3, P3) were re-checked against what their pools really are:
the cut of N1 (the prototype ticket) and the five reality checks. Which phases make wave 1 now, as units that clear 15
single-gap cards, still queued as file-disjoint pairs under the cap of two? Where a pool shrank, the user decides whether to
keep it as a narrower unit, merge units, or replace it from the left-out entries (R3 split, R2, N2, N6c, others). The census
row audit (tickets 16 and 17) informs whether releasing wrongly held cards belongs in wave 1.

## Answer

Resolved 2026-11-14 with the user, after the cut of N1, ten pool reality checks (tickets 11 to 15, 19 to 22), the census
audit and pilot (16, 17, 23), the census-signature sizing (24) and the amount-modifier check (25).

Wave 1 is three parser phases plus a census-release track:
- **R4, the projected-player unit** (player as an effect's subject: "that player discards", shuffle/pay; 28 single-gap cards,
  mixed verbs; the possessed-zone unit is 15 with no margin and is deferred).
- **P3 as one machinery unit** (anaphoric predicates on `TargetMatchesFilter`; 28 at the ceiling, 33 of 46 real gaps land
  without R2 and R6).
- **Damage-event replacements** (about 21 single-gap cards, mixed kinds, unmeasured; needs a parser probe before its cut).
They run as pairs under the cap of two, file-disjoint, queue order R4, P3, damage-event.
- **Census release**, a track run by workers rather than an upstream phase until verified: every census row audited by two
  blind readers, runtime tests for rows both call parse-right, release in verified batches with at most ten shapes per PR.
  The cheap route (releasing rows by parse signature shared with supported cards) was measured and does not beat chance
  (15% parse-right among 20 flagged rows against 6% to 14% at random), so release needs per-row evidence.

Left out of wave 1, with reasons recorded in the tickets: N1 (four units, each under 15), C5 (only the spend riders reach
20 and they sit in `mana.rs`), N4 (same-name 16 needs an engine restriction), Q3 (4 real binding cases, 47 undecided),
R2 (about 9 real), R3 (18 at most, some correct), N2 (largest unit 6), N6c (largest 11), spend restrictions (20, about
14 wordings over the shape cap), R3 rebind (uncertain). Expected size, at ceilings and with overlaps: about 77 cards from the
three parser phases (0.2% of 36,287) plus whatever verified releases the track yields (the readers' rate points to 120 to 410,
unmeasured at scale).
