# Entry 44: real-game P/T number through a stack split

Built from: client at upstream main `0e32281ed8`; "new" = plus the five files of commit `6561e26561` (same bytes as the farm overlay `md5:17e58bdc5ad0`), "old" = unmodified main. Both used the same engine WASM, built on minto-2 from `0e32281ed8` with `scripts/build-wasm.sh` (profile wasm-dev), so both contain the settled P/T publication from #11769. Card data (`card-data.json`) was copied from a Dec 3 build of main (older than `0e32281ed8`; the cards used here, Giant Growth and Incremental Growth, resolved correctly). Client served by vite dev servers on minto-2 (ports 6061 new, 6062 old), reached through an ssh tunnel from the in-app Browser pane at 1400x900 emulated. Audio muted (Mute button, volume 0%). The Browser tab was closed and the servers stopped afterwards.

Game: real vs-AI Commander game (Medium AI, random decks, 2 players). Created through debug actions (the same `GameAction.Debug` the Debug Panel sends, dispatched from the page console because the panel's forms need many clicks): infinite mana, five or ten white 1/1 "Warrior" token presets (the token Secure the Wastes makes) as one collapsed stack, and the real cards Giant Growth and Incremental Growth in hand. Both spells were cast through the normal cast, target and pass-priority actions; the AI passed. Nothing else was changed.

How the frames were taken: a MutationObserver in the page logs when each `[data-pt-float]` number is added and removed (wall time, `performance.now`). For a frame at time T the page pauses the number's Web Animation T ms after it was added (T = 100, 400, 800), so the screenshot (which takes much longer than T) shows exactly the state at T. The game itself is not paused: the commit and the stack split happened on their own clock.

| File | Code | Setting | Time after number appears | What it shows |
|---|---|---|---|---|
| new-giant-growth-100ms-full.jpg | new | Full VFX | 102 ms | "+3/+3" over the stack; one token already split off as a 4/4 beside the stack |
| new-giant-growth-400ms-full.jpg | new | Full VFX | 401 ms | "+3/+3" still showing above the stack after the 4/4 token was split off |
| new-giant-growth-800ms-full-opacity-0.07.jpg | new | Full VFX | 801 ms | the number is still in the document (computed opacity 0.07, animation currentTime 783 of 900 ms), but fading, so the frame shows nothing visible |
| new-incremental-growth-400ms-full.jpg | new | Full VFX | 401 ms | "+1/+1", "+2/+2", "+3/+3" on three rows after the three counter targets split off (2/2, 3/3, 4/4 beside the stack of 4) |
| new-incremental-growth-400ms-minimal.jpg | new | Minimal VFX (Settings > VFX quality) | 401-402 ms | the same three rows, still (no rise) |
| old-giant-growth-400ms-full-number-gone.jpg | old | Full VFX | 401 ms | same board (4/4 split off, stack of 4): no number. It was removed at 208 ms |
| old-incremental-growth-400ms-full-numbers-gone.jpg | old | Full VFX | 401 ms | all three tokens split off: no numbers. All three removed at 215 ms |

Wall time the number stayed in the document (observer log, not paused runs):

| Case | old (main) | new |
|---|---|---|
| Giant Growth on a non-representative token of five, Full VFX | 208 ms | 972 ms |
| Incremental Growth, three rows, Full VFX | 215 ms (all three) | not run unpaused; the paused frames show all three still present at 401 ms |
| Incremental Growth, three rows, Minimal VFX | not run | 1529 ms (all three) |
| Giant Growth, first run on new (paused at 401 ms) | | still present at 401 ms |

## Plainly, what did not work or differs
- The 800 ms frame cannot show a number: the number fades out over its last 40 percent, so at 801 ms it is almost transparent (opacity 0.07). Its presence there is proven by the DOM check, not by the picture.
- Old code was captured only on a token that is not the stack's representative (the old code's behaviour depends on which token is pumped, as the plan says). I did not capture the representative case on either code.
- The old-code runs used a different game (a new match on port 6062), and the picture shows a different background and board; the setup was the same. Frame timing is from the in-page observer, not video.
- Minimal VFX: the number stayed 1529 ms, longer than Full VFX (972 ms). That comes from the existing duration rules for that setting (not changed here); I did not investigate it further. Old code under Minimal was not captured.
- Reduced motion (the OS media query) cannot be emulated with the tools here. Minimal VFX uses the same `still` branch in the code (`reduceMotion === true || vfxQuality === "minimal"`) and is covered by a unit test for both.
- Only 2-player games, one screen size (1400x900 emulated). No touch, no 3 or 4 player games, no controlled-seat or spectator view, no undo or rewind mid-glow in a real game.
- Card data is from an older build than the engine (see top); no card in the run depended on it beyond Giant Growth, Incremental Growth and the token preset.
- No video; stills only.
