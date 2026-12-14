# Layout contract M2 reconciliation

Branch `feat/layout-contract-m2`, based on Slice 1 `4b3a356d27`.

## Reconciliation checklist

- [ ] `client/src/pages/GamePage.tsx:2020–2031` still bounds the rail when `plan.railScroll` engages the reversed scrollport. This is not the removed battlefield clamp. Preserve the existing docked path; floating drops must not inherit the scrollport's bounds.
- [ ] `client/src/hooks/useGameLayout.ts:25–40` measures the rail and piles by querying and observing descendants of the game column. A portaled node is no longer a descendant; do not feed its new dimensions back into allocation while detached, and bind measurement to the new docked node after re-dock.
- [ ] `client/src/pages/GamePage.tsx:1740,1910–1926` puts the hand row inside the paint-containing frame. A sibling root above that frame would paint above every hand card, regardless of the card's local z-index (`client/src/components/hand/PlayerHand.tsx:695–703`). The host needs a layer below lifted/carried cards.
- [ ] `client/src/hooks/useGameLayout.ts:46–53` memoizes by intrinsic demand and layout settings. A floating position must not enter those dependencies, including indirectly through an entire `WidgetOverride` object.

## Round 2 follow-ups

- The existing column clip remains in the floating layout, but paint containment and the grid stacking context are disabled in that layout only. The hand row and floating host then share the game root's stacking context (hand 37, host 36). Reconcile if Slice 1 moves its fixed overlays back inside the column or relies on it as a fixed containing block.

## Registry design decision: AttachmentFan / overflow drawers — superseded

Raised by the M5 session (`local_76612f16-bcc2-4caf-8317-c7d4a6a26e35`,
`feat/layout-contract-m5`, merged M2's head `d66d89739b` as its provisional
base): should `AttachmentFan` (per-permanent, N live instances) and the
battlefield overflow drawers (up to 8 seats × 3 zones) get their own
free-placement registry roles?

**Original call (below) was wrong on both premises; superseded by M5's
correction, which I independently verified against source.**

- `AttachmentFan` is a singleton, not N live instances. M2's own checkout
  (inherited from Slice 1) already documents this at
  `client/src/components/board/AttachmentFan.tsx:91-93`: "a single
  portaled overlay (GamePage.tsx:1885), not a per-permanent component —
  one subscription, not an O(board) cost." It reads one scalar
  `useUiStore(s => s.attachmentFanHostId)`, not a set. A singleton
  `"drawer:fan"` registry role is safe — no N-instance collision exists.
- The overflow drawers don't need object-ID keying either. M5's
  `DrawerWidgetId` parameterizes by seat index + zone
  (`drawer:overflow:${number}:${OverflowZone}` etc.), not by engine
  object/prompt ID, so each seat×zone pair is already a distinct
  `WidgetOverride` map key — no shared-slot collision, no ADDENDUM
  role-ID violation.
- Seat-index convention — confirmed fixed by M5, verified against their
  actual commit. M5 initially keyed the drawer roles by raw engine
  `PlayerId`, which I'd flagged as a stability risk (a `PlayerId` isn't
  guaranteed to map to the same visual seat across games, unlike the
  viewer-relative `layoutSlot` the existing `SplitSeatWidgetId` roles use
  — `GameBoard.tsx:329` `layoutSlot={opponentSlots.indexOf(opponentId)}`,
  `opponentSlots = getAllOpponentIds(gameState, myId)`). M5 found the same
  bug in Astra's drawer code independently and fixed it in
  `feat/layout-contract-m5` commit `b58e9f0155` — I read that commit and
  worth noting: `client/src/hooks/useDrawerSeat.ts` directly in the M5
  worktree myself (not just the report). It resolves to `"self"` or
  `` `opponent:${slot}` `` via `getAllOpponentIds(gameState, perspective)`
  — the exact same viewer-relative convention `layoutSlot` uses — plus a
  `drawer:zone:shared:*` role for shared piles where holder and opener
  seats can differ. Confirmed correct.

**Action:** do not add a hand-style structural exemption for these two in
the registry. M5's own implementation already covers them correctly;
their seat-keying now matches the existing `layoutSlot` convention. If
M2's own registry work ever needs a seat-keyed id, reuse
`useDrawerSeat`'s pattern (or `layoutSlot` directly) — never raw
`PlayerId`.

<details>
<summary>Original (incorrect) call, kept for the record</summary>

Decision: no, keep them anchored-to-board-object and out of the registry
entirely, same as the hand — but for a structural reason, not the hand's
gesture reason. `WidgetOverride` is keyed by one `WidgetId` -> one
placement/size entry. That's fine for roles where at most one instance is
ever visible (dialogs) or every instance intentionally shares one position
(`opponentHud:multiplayer`). It breaks for roles with N simultaneously-live
instances each needing independent geometry: one override entry can't
represent 24 independent drawer positions. Making the id instance-keyed
(per permanent/seat-zone) would violate the ADDENDUM's explicit role-ID
rule ("never engine object IDs or transient prompt IDs, so placement
survives across games"). A per-instance relative-offset mechanism could
work but is a different, undesigned feature — not something to improvise
inside M5. Revisit only as its own milestone if Howard asks for
per-instance nudging later.

This was wrong: it assumed AttachmentFan has N live instances and that
overflow drawers would need object-ID keying. Neither holds — see above.

</details>

## Cross-session overlap: M3 (true per-device defaults)

Flagged by the M3 session (`local_5ea0b376-e74d-421f-9802-4d8c99a16825`,
worktree `layout-contract-m3`, branch `feat/layout-contract-m3`, also
stacked on Slice 1 `4b3a356d27`), confirmed by diffing both branches against
the shared base:

- `client/src/stores/preferencesStore.ts` — **real conflict, not just
  adjacent surface.** M2 removes `FlexWidgetKey`, `FlexTableSize`, `scales`,
  `widgets`, `opponentHudByTableSize` entirely and replaces them with
  `overrides: Partial<Record<AdjustableWidgetId, WidgetOverride>>` plus a
  migration function. M3 added one additive field (`gameDeviceOverride`)
  against the pre-M2 shape. M3's field needs to move onto the new
  `overrides`-keyed shape once M2 lands — M2's rename is the foundational
  one per the ADDENDUM, so M3 rebases onto M2, not the other way round.
- `client/src/hooks/useGameLayout.ts` / `gameLayout.ts` — both additive to
  the same `resolveGameLayout()`/`GameLayoutInputs` call: M2 adds
  `railReservation`/`stackReservation`/`pilesReservation`/`barReservation`
  (all optional), M3 adds `device: GameDeviceProfile` dispatch. Should merge
  mechanically once one rebases on the other; whoever lands second must
  carry both sets of new fields through.
- `client/src/pages/GamePage.tsx` — **corrected after diffing: not a small
  adjacent edit, a full wrap.** M2 wraps the entire `GamePageContent` return
  JSX in `<FloatingWidgetHost style={gamePageStyle}>...</FloatingWidgetHost>`
  (opens ~1736, closes ~2787), spanning M3's edit points at 1729, 1916–1932
  and 2788. Also renames `GameBoard` -> `BattlefieldViewport` and
  `DraggableWidget`'s `target={{kind:"widget",key:...}}` prop to a plain
  `id="..."` string. M3's edits still work once wrapped (one JSX level
  deeper), but M3 must rebase by reapplying its diff against M2's final head,
  not hand-merge by current line number — every number it posted will shift.

Agreed with M3 (2026-12-13): M3 holds its `gameDeviceOverride` rebase until
M2's 5 commits are stable and reviewed, then rebases onto the new
`overrides` shape. Revisit if Howard/lead wants the order reversed.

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

### 8-seat forced-split stress test — results (2026-12-13)

Full raw data: `tmp-m2-perf.uYWElN/STANDALONE-RESULTS.md` (M2's own corner-resize/
free-move workflow, standalone) and `tmp-m2-perf.uYWElN/STOCK-RESULTS.md`
(stock rail/splitter drag-resize on pinned main `5c2d462413`, Slice 1
`4b3a356d27`, and M2 `bf855cccf7`, same fixture, 3 runs each, inspect/
rotate/restore reported as separate samples). Both files verified by me
against their raw Playwright/browser logs (`*-browser.log` alongside each),
not self-certified — numbers match exactly, every test run actually passed,
and `git diff --quiet` against each pinned ref confirmed no tracked-source
drift in any of the three builds or the real M2 worktree.

**M2's own corner-resize/free-move workflow (standalone):** cheap. Corner
shrink: 16.7ms frame p95, 480 fit/0 clone/480 schedule calls across 60 move
events (8 seats × 60 = 480, consistent), **0 resolver calls during the
drag itself** — satisfies the hard "resolver must not recompute per frame"
constraint. Free-move rail drag: same frame p95, 45 preview paints, 0
seat:fit/clone/schedule calls, 0 resolver calls.

**Stock workflow, 3-way comparison:** no repeatable frame-p95 regression.
Stock drag/resize matched Slice 1's commit and fit/schedule counts on M2
almost exactly. The rotate/restore worst-frame tail (66.7–133ms) is
present on ALL THREE builds including pinned main — it is not an M2
regression, it is the cost of a full-page viewport reflow during
Playwright's `setViewportSize`, independent of this feature.

**Real, measured finding:** M2 does roughly 2× the `seat:fit`/
`seat:schedule` work during rotation specifically (15–16 vs. 8 on both
baselines) without worsening the observed worst-frame interval. Traced the
mechanism (not fully root-caused): `useFitSeatZoom.ts`'s own logic is
unchanged between Slice 1 and M2 (diff is instrumentation-only, plus one
functionally-equivalent `scales` → `overrides.scale` rename in
`affectsSeat`); the extra calls come from `schedule()` firing roughly twice
as often per seat during the rotation reflow on M2, most likely from the
new sibling `FloatingWidgetHost` changing how many distinct `ResizeObserver`
size transitions the seat's container goes through during the page-wide
reflow. This is a one-time cost on a rare event (device rotation), not a
per-frame or per-drag cost, and it does not violate the stated hard
constraint (resolver/frame stability during drag). Recommend treating it
as a known, accepted cost rather than a blocker — flagging to Howard/the
lead for sign-off rather than closing it out unilaterally, since "is 2x
rotation refits acceptable" is a product call, not an engineering one.

**Gate status: cleared for frame-timing/resolver-stability correctness.**
The one open item (2x rotation refit count) does not regress frame
intervals and is not disqualifying on its own, but is reported rather than
silently accepted.

**Sign-off (2026-12-14):** the lead session approved treating the 2x
rotation `seat:fit`/`seat:schedule` cost as a known, accepted cost — bounded,
rare (device rotation only), doesn't violate the per-frame/per-drag hard
constraint, and the mechanism was traced rather than left unexplained.
No further action needed on this item. The performance gate is fully
closed: M2 is feature-complete and verified, with nothing further pending
from this round of review.
