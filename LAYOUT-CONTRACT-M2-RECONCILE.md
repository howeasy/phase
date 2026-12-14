# Layout contract M2 reconciliation

Branch `feat/layout-contract-m2`, based on Slice 1 `4b3a356d27`.

## Reconciliation checklist

- [ ] `client/src/pages/GamePage.tsx:2020–2031` still bounds the rail when `plan.railScroll` engages the reversed scrollport. This is not the removed battlefield clamp. Preserve the existing docked path; floating drops must not inherit the scrollport's bounds.
- [ ] `client/src/hooks/useGameLayout.ts:25–40` measures the rail and piles by querying and observing descendants of the game column. A portaled node is no longer a descendant; do not feed its new dimensions back into allocation while detached, and bind measurement to the new docked node after re-dock.
- [ ] `client/src/pages/GamePage.tsx:1740,1910–1926` puts the hand row inside the paint-containing frame. A sibling root above that frame would paint above every hand card, regardless of the card's local z-index (`client/src/components/hand/PlayerHand.tsx:695–703`). The host needs a layer below lifted/carried cards.
- [ ] `client/src/hooks/useGameLayout.ts:46–53` memoizes by intrinsic demand and layout settings. A floating position must not enter those dependencies, including indirectly through an entire `WidgetOverride` object.

## Round 2 follow-ups

- The existing column clip remains in the floating layout, but paint containment and the grid stacking context are disabled in that layout only. The hand row and floating host then share the game root's stacking context (hand 37, host 36). Reconcile if Slice 1 moves its fixed overlays back inside the column or relies on it as a fixed containing block.

## Performance gate

- Benchmark builds: `VITE_LAYOUT_PERF=1 VITE_LAYOUT_FREE_RESIZE=1 pnpm --dir client build` for M2. Leave `VITE_LAYOUT_FREE_RESIZE` unset for player builds. Set the same viewport, browser, data and engine build profile on pinned main.
- Run `LAYOUT_PERF_VARIANT=<sha> LAYOUT_PERF_CORNERS=1 pnpm --dir client exec playwright test splitterSeamDrag.spec.ts -g '^M2 performance'` for M2. For the pinned main server use `LAYOUT_PERF_VARIANT=<sha> LAYOUT_PERF_BASE_URL=<url>` with `LAYOUT_PERF_CORNERS` unset (stock band splitter). The external main run must use the same fixture and probe, otherwise the numbers are not comparable.
- The probe reports per-scenario frame percentiles, React commits, input-to-next-paint opportunity (double-rAF proxy), and observed `seat:held` transitions for both variants. Exact `seat:fit`, `seat:clone`, and `seat:schedule` counts require the same `VITE_LAYOUT_PERF` counter taps in both builds. The stock baseline cannot report those exact counts without the taps.

### Browser correctness baseline

The full M2 Chromium run reported 44 passed, 5 failed, and 1 skipped (the opt-in performance case). The five failures below matched the same assertions and values on Slice 1 `4b3a356d27`. The lead independently reproduced the `768x1024` touch result (`Received: 186`) after a from-scratch Vite build in the Slice 1 worktree. These failures are pre-existing; they do not clear or replace the performance gate.

| Spec and Playwright test name | Slice 1 → M2 assertion | Result on both |
| --- | --- | --- |
| `client/e2e/layoutResizeGrip.spec.ts`: `768x1024 › the action rail grip resizes without moving, 768x1024, 2 players, touch` | `176:58` → `183:58` | Expected `< 1`; received `186`. |
| `client/e2e/layoutResizeGrip.spec.ts`: `820x1180 › the action rail grip resizes without moving, 820x1180, 2 players, touch` | `176:58` → `183:58` | Expected `< 1`; received `199`. |
| `client/e2e/layoutResizeGrip.spec.ts`: `the compact rail's resize hitbox stays inside the widget during a drag` | `230:66` → `237:66` | Expected `< 28.5`; received `42.5` after the 15 s poll. |
| `client/e2e/splitterSeamDrag.spec.ts`: `3840x2160 › a hand card covers the grip mark, and a drag from the grip's hit area above the mark moves the seam with the log closed` | `224:36` → `231:36` | Expected `"hand card"`; received `null`. |
| `client/e2e/splitterSeamDrag.spec.ts`: `3840x2160 › a hand card covers the grip mark, and a drag from the grip's hit area above the mark moves the seam with the log open` | `224:36` → `231:36` | Expected `"hand card"`; received `null`. |
