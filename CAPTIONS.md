# e45 real-game frames (stack controller name tag)

Real Commander games against AI (Vite dev build, audio muted), one game each for 2, 3 and 4 seats, stack panel with one entry per seat (2 seats: two entries, 3: three, 4: four): Lightning Bolt (You), Counterspell, Giant Growth, Fireball. The stack entries are put into the running game's state from the page console (the engine was not producing a stack of that size on demand), so the stack contents are staged; seat names and colours, layout and CSS are the app's own. The card art is the app's no-art tile (the staged cards have no image here), so the line above each pill is the app's own card-title text, which is always 1px larger than the player name on the pill. Opponent names differ between games because the seats are random.

- before = `9561aa7bae` (the stack code is identical on current upstream main `fa6fd1b79d`; no file under `client/src/components/stack` differs). Before shots are 4 seats.
- after = the follow-up commit `e14754e1d2` on top of `1b991d64ed`
- phone = 390x844 viewport, desktop = 1440x900; stack scale 1 and 2 (the largest the setting allows)

## What the pill is now

The pill and the card title scale with the card. The player name is 3.6% of the card's height (never below 11px), the pill is 1.6 times that tall (never below 18px), and the card title is always 1px larger than the name. The pill hugs the title line: top = 9 + 1.25 lines of title text + 1px. The 44px hit area is a transparent button around it.

| card height | where | name / title text | pill | fan step |
|---|---|---|---|---|
| 156-232 | phone and desktop scale 1, 3 and 4 seats | 11px / 12px | 18px | 48 |
| 285 | desktop, 2 seats, scale 1 | 11px / 12px | 18px | 48 |
| 331 | phone, 2 seats, scale 2 | 12px / 13px | 19px | 50 |
| 402 | desktop, 4 seats, scale 2 | 14px / 15px | 22px | 55 |
| 464 | desktop, 3 seats, scale 2 | 17px / 18px | 27px | 64 |
| 570 | desktop, 2 seats, scale 2 | 21px / 22px | 34px | 76 |

(The mock-up's pill is 16px; this is larger by Howard's call, because 16px read too small on desktop.)

## Files

All after shots are named `after-<seats>seat-<phone-390|desktop-1440>-scale<1|2>.jpg` (2, 3 and 4 seats, 12 files). Before: `before-phone-390-scale1.jpg`, `before-phone-390-scale2.jpg`, `before-desktop-1440-scale1.jpg`, `before-desktop-1440-scale2.jpg` (name tag is a 44px disc, step 72 at scale 1).

Long names truncate with an ellipsis and keep the full name for tap and assistive tech: "Heroes in a Half Shell" (4 seats) and "Kaalia of the Vast" (3 seats) are cut at the pill's cap (80px at the smallest size, scaling with the pill, never more than 65% of the card).

Note: when the Browser pane is hidden the page does not repaint; each frame was taken after a 1px viewport nudge to force a repaint and 3 s after re-mounting the stack, so entrance animations had finished.
