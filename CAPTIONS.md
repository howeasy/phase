# e45 real-game frames (stack controller name tag)

Real Commander games against AI (Vite dev build, audio muted), one game each for 2, 3 and 4 seats, stack panel with one entry per seat (2 seats: two entries, 3: three, 4: four): Lightning Bolt (You), Counterspell, Giant Growth, Fireball. The stack entries are put into the running game's state from the page console (the engine was not producing a stack of that size on demand), so the stack contents are staged; seat names and colours, layout and CSS are the app's own. The card art is the app's no-art tile (the staged cards have no image here), so the line above each pill is the app's own card-title text, which now takes the pill's text size. Opponent names differ between games because the seats are random.

- before = `9561aa7bae` (the stack code is identical on current upstream main `fa6fd1b79d`; no file under `client/src/components/stack` differs). Before shots are 4 seats.
- after = the follow-up commit on `1b991d64ed` (see the PR body for the sha)
- phone = 390x844 viewport, desktop = 1440x900; stack scale 1 and 2 (the largest the setting allows)

## What the pill is now

The pill and the card title scale with the card. Text is 3.6% of the card's height (never below 11px) and the pill is twice that tall (never below 22px). The pill hugs the title line: top = 9 + 1.25 lines of text + 1px. The 44px hit area is a transparent button around it.

| card height | where | text | pill | fan step |
|---|---|---|---|---|
| 156-232 | phone and desktop scale 1, 3 and 4 seats | 11px | 22px | 50 |
| 285 | desktop, 2 seats, scale 1 | 11px | 22px | 50 |
| 331 | phone, 2 seats, scale 2 | 12px | 24px | 53 |
| 402 | desktop, 4 seats, scale 2 | 14px | 28px | 60 |
| 464 | desktop, 3 seats, scale 2 | 17px | 34px | 70 |
| 570 | desktop, 2 seats, scale 2 | 21px | 42px | 83 |

(The mock-up's pill is 16px; this is larger by Howard's call, because 16px read too small on desktop.)

## Files

All after shots are named `after-<seats>seat-<phone-390|desktop-1440>-scale<1|2>.jpg` (2, 3 and 4 seats, 12 files). Before: `before-phone-390-scale1.jpg`, `before-phone-390-scale2.jpg`, `before-desktop-1440-scale1.jpg`, `before-desktop-1440-scale2.jpg` (name tag is a 44px disc, step 72 at scale 1).

Long names truncate with an ellipsis and keep the full name for tap and assistive tech: "Heroes in a Half Shell" (4 seats) and "Kaalia of the Vast" (3 seats) are cut at the pill's cap (80px at the smallest size, scaling with the pill, never more than 65% of the card).

Note: when the Browser pane is hidden the page does not repaint; each frame was taken after a 1px viewport nudge to force a repaint and 3 s after re-mounting the stack, so entrance animations had finished.
