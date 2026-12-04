# e45 real-game frames (stack controller name tag)

Real 4-seat Commander game against AI (Vite dev build, audio muted), stack panel with four entries, one per seat: Lightning Bolt (You), Counterspell, Giant Growth, Fireball. The stack entries are put into the running game's state from the page console (the engine was not producing a four-seat stack on demand), so the stack contents are staged; cards, seat names and colours, layout and CSS are the app's own. Opponent names differ between the before and after games because the seats are random.

- before = `9561aa7bae` (the stack code is identical on current upstream main `fa6fd1b79d`; no file under `client/src/components/stack` differs)
- after = head `1b991d64ed`
- phone = 390x844 viewport, desktop = 1440x900; stack scale 1 and 2 (the largest the setting allows)

Measured in the page (card tops, spell rows): before step 72 on scale 1 desktop; after step 48 (scale 1), 69 (scale 2 desktop), pill 16px tall.

| file | state |
|---|---|
| before-phone-390-scale1.jpg, before-phone-390-scale2.jpg | name tag is a 44px disc |
| after-phone-390-scale1.jpg, after-phone-390-scale2.jpg | flat 16px pill |
| before-desktop-1440-scale1.jpg, before-desktop-1440-scale2.jpg | disc |
| after-desktop-1440-scale1.jpg, after-desktop-1440-scale2.jpg | pill |

Note: when the Browser pane is hidden the page does not repaint; each frame was taken after a 1px viewport nudge to force a repaint and 2.5 s after re-mounting the stack, so entrance animations had finished.
