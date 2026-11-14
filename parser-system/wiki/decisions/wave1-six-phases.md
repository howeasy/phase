# The six phases of wave 1

On 2026-11-14 the user chose wave 1 (ticket 05) from the pools at baseline `2e83200477`: N1, R4, C5, N4, Q3, P3, queued as
three file-disjoint pairs (N1 with C5, R4 with Q3, N4 with P3). Single-gap pools at that baseline: N1 162, R4 145, C5 112,
N4 94, Q3 87, P3 80 (raw 680, overlapping).

The user chose this over the literal selection rule (R3, R2, N1, R4, N2, C5; raw 1,068). Reasons recorded: R3's pool mixes
event amounts with referent characteristics; R2 collides with four open engine PRs (10636, 10637, 10574, 10540); N2 overlaps
10740 and 10477; N6c waits on N1 to N5; R1's precision was 1 of 8; P1a is a family, not a unit. N1, R4 and N4 share
`oracle_nom` files, so they run one after another.

Next: ticket 08 cuts N1 as a prototype of the just-in-time procedure (worker started on minto-1 2026-11-14); the other five cuts
graduate from the map's fog once that shows what a cut costs.
