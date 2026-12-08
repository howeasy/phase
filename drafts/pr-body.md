## Summary

Docks the local player's plate and phase tiles into a 54px bar under the hand on desktop windows at least 1024px wide and 500px tall, marks the turn owner's plate in their seat colour, and reserves room for the hand, piles and action panel. Replaces the rail's four pass-mode buttons and separate Manual toggle with one mode icon that opens a menu and a Manual icon beside it, including tablet, phone and short-desktop layouts.

#11878 is now merged here; this is no longer a pending stack on that PR. Its life-animation and saved-state corrections close the carried review findings F1–F4; they are not new slim-bar rules behaviour.

## Files changed

- HUD: `client/src/components/hud/{PlayerBar,PlayerHud,HudPlate,OpponentHud}.tsx`, `client/src/components/hud/{turnPlate,turnStepText}.ts`; `PlayerBar` reuses the shared plate tones and phase tiles.
- Board and hand layout: `client/src/pages/GamePage.tsx`, `client/src/components/board/{ActionButton,ActionRailStatusRow,CommanderDamage,GameBoard,OpponentSeatHeader,OpponentSeatPane,PlayerArea,UndoButton}.tsx`, `client/src/components/hand/{HandBadge,OpponentHand,PlayerHand,CompanionFanCard}.tsx`, `client/src/components/hand/handFanPresentation.ts`, `client/src/index.css`, `client/src/constants/ui.ts`, `client/src/viewmodel/seatList.ts`.
- Controls and previews: `client/src/components/controls/{PriorityModeChip,priorityModeIcons,MobilePhaseChip,PhaseStopBar}.tsx`, `client/src/components/menu/PopoverMenu.tsx`, `client/src/stores/uiStore.ts`; removes `client/src/components/controls/PriorityControl.tsx` and `client/src/components/controls/__tests__/PriorityControl.test.tsx`.
- Localized control text: `client/src/i18n/locales/{de,en,es,fr,it,ja,pl,pt,zh}/game.json`.
- Browser coverage: `client/e2e/{slimBar,priorityControlTargets,handFanBounds,gameChromeScale}.spec.ts`, with shared `client/e2e/hitTargetReach.ts`.
- Unit coverage includes `client/src/components/controls/__tests__/PriorityModeChip.test.tsx`, `client/src/components/hud/__tests__/PlayerBar.keys.test.tsx` and `client/src/stores/__tests__/uiStoreHoverLatency.test.ts`.

## Track

Developer

## LLM

Model: claude-sonnet-5-5
Tier: Frontier
Thinking: medium

## Implementation method (required)

Method: not-applicable — the slim-bar change is client layout, presentation and interaction; the engine/protocol corrections referenced in the review reply came through the now-merged #11878.

## CR references

The existing `MobilePhaseChip.tsx:120–123` annotation cites CR 502.4 for showing Untap as information rather than a selectable stop. No new rules implementation is claimed by this layout change; the local Comprehensive Rules text was unavailable for independent revalidation of that inherited citation.

## Differences from the approved mock-up

| Mock-up / previous body / merged main | This PR now | Owner direction / evidence |
|---|---|---|
| Four pass modes in the action rail, with Manual separate | One current-mode icon opens a menu containing all four named modes, their explanations and the selected mark; Manual is the adjacent icon. The rail's four mode buttons and old Manual toggle are gone. | "We should update the current slimbar PR if its not merged to put this in"; "Menu". `PriorityModeChip.tsx:63–167`; `GamePage.tsx:2036–2048`. |
| Desktop-only presentation is insufficient | The pair sits on the slim bar; below 1024px it sits to the right of the condensed phase, on the left in portrait and in the status row in landscape. On desktop windows under 500px tall it sits above the pass button instead. | "Theres nothing for tablet and mobile. I need to see all res'". `GamePage.tsx:1993–2002,2043–2048`; `ActionRailStatusRow.tsx:55–58`; `useIsCompactHeight.ts:5–18`. |
| Icons too far apart | The drawn faces have a 2px gap on mouse screens and a 4px gap on touch; the touch hit boxes remain adjacent, non-overlapping 44px squares. | "Make the two icons closer to each other and then should be good to go." `PriorityModeChip.tsx:34–38,63,92,159`; `priorityControlTargets.spec.ts:121–123`. |
| Main's just-merged #11889 gives each of its four mode tiles a hit area at least 44px wide and tall, on mouse as well as touch | This PR's mode and Manual chips are 28×28px, with no larger hit area on mouse; they become 44×44px on touch only. Menu rows are at least 44px tall everywhere. This deliberately does **not** retain main's mouse-size 44px tile cases. | "We should auto adjust to fit touch displays in places where we have to and leave desktop as is". `PriorityModeChip.tsx:34–38,134`; [#11889's mode-tile spec](https://github.com/phase-rs/phase/pull/11889/files), `client/e2e/priorityControlTargets.spec.ts:193–210,281–305`, checks both pointer types and 2–4 seats. |
| #11889's `PriorityControl`, label/icon switch and unit test | Removes the `PriorityControl` component and its portrait-touch glyph/other-screen label switch; `PriorityModeChip` replaces them with an icon-only trigger on every layout and readable mode names/descriptions in the menu. `PriorityModeChip.test.tsx` replaces the removed `PriorityControl.test.tsx`; `priorityControlTargets.spec.ts` is rewritten for the replacement UI rather than deleted. | `PriorityModeChip.tsx:58–60,71–96,115–141`; `PriorityModeChip.test.tsx:64–150`; `priorityControlTargets.spec.ts:90–159`. |
| Ten phase tiles; no Cleanup tile | Eleven tiles including Cleanup; Untap is informational in the phase sheet. The bar first degrades to the named current step, then moves trailing mana/badges and stops into a details menu; mode and Manual stay inline. | `PhaseStopBar.tsx:26–37`; `MobilePhaseChip.tsx:120–125`; `PlayerBar.tsx:467–566`. |
| A 50px bar | 54px, with a fixed-width life block; full/compact/collapsed arrangements are measured against the available slot. | `PlayerBar.tsx:151–157,372,442–445`. The old body records that the 54px value still awaited the owner's look; no new approval is claimed. |
| Rose turn outline; cyan valid-target mark | Deep seat-colour tint and inset edge preserve the rose/emerald turn border; valid player targets use dashed lime. Opponent step chips yield to the player's full name. | `turnPlate.ts:1–10`; `HudPlate.tsx:47–65`; `OpponentHud.tsx:73–95`. |
| Cards lift/preview immediately while crossing the hand | The slim hand keeps a 150ms minimum dwell, including when another preview is already open; the first preview also respects a longer configured preference. | `PlayerHand.tsx:566–568`; `uiStore.ts:602–613`; `uiStoreHoverLatency.test.ts:116–147`. |

## Also fixed on this head

- The corner-input regression now exposes a real hand card at the bar's rounded cutout, verifies that exact card wins the hit test, clicks the point and checks that the card stays selected/raised after the pointer leaves (`slimBar.spec.ts:213–247`).
- Escape closes an activation-owning menu without reaching the table's auto-pass shortcut. Only Escape is captured; Tab keeps its existing bubble routing, including Shift+Tab back to the stack menu's bell (`PopoverMenu.tsx:248–295`; `StackDisplayExit.test.tsx:643–660`).
- The mode menu supports arrows, Home/End, Enter/Space and Tab; selection and Escape return focus to the trigger. Tab closes the mode menu and leaves native onward navigation intact (`PriorityModeChip.tsx:18–31,102–111`; `PriorityModeChip.test.tsx:120–150`).
- Closing either bar menu with Escape preserves armed auto-pass and restores focus even if remeasurement recreates the trigger (`PlayerBar.keys.test.tsx:63–88`).

## Known limits

- The slim bar itself is desktop-only; narrower screens keep the stacked plate and condensed phase chip, with the new mode/Manual pair beside that chip. Short desktop windows keep the stacked plate and place the pair above pass.
- Mouse chips are intentionally 28×28px, not 44×44px. The menu is the readable explanation/selection surface; touch chips expand their hit boxes without spreading their drawn faces apart.
- Earlier numeric overlap, card-width and resize observations are not repeated as current-head measurements: they have not been remeasured for this draft.

## Verification

- [ ] Required checks ran clean, or the exact CI-owned alternative is stated below.
- [ ] Gate A output below is for the current committed head.
- [ ] Final review-impl below is clean for the current committed head.
- [x] Both anchors cite existing analogous code at the same seam.

- Frontend checks and test counts: TBD.
- Browser checks and test counts: TBD.
- Rust checks and test counts: TBD.
- Current-head red/revert evidence: TBD; earlier-head runs are not represented as current-head results.
- Source-confirmed reach coverage: #11889's touch cases at 744×1133, 820×1180, 1024×1366, 1366×1024, 1180×820 and 1024×768, each with 2, 3 and 4 seats, now exercise both chips and all four menu rows through `client/e2e/hitTargetReach.ts` (`priorityControlTargets.spec.ts:199–218`). The shared helper measures continuous, unobscured 44px horizontal and vertical reach, including fractional edges (`hitTargetReach.ts:7–59`). Main's mouse-size 44px cases are not carried because mouse chips deliberately remain 28px.
- Source-confirmed responsive coverage: `priorityControlTargets.spec.ts:79–159` covers desktop, 1440p, 4K, short desktop, both phone orientations and both tablet orientations, with 2–4 seats. Test existence is verified; execution on the current head is TBD.

## Gate A

TBD

## Anchored on

- `client/src/hooks/useLifeBarFits.ts:30–32` — viewport observation through `observeViewportSize`, the existing measurement pattern reused by responsive HUD layout.
- `client/src/components/hud/HudPlate.tsx:47–65` — shared plate tone and turn-border tables reused by the slim bar.

## Final review-impl

TBD

## Claimed parse impact

None claimed by the slim-bar change. Current-head parse-diff evidence: TBD.

## Scope Expansion

The pass-mode menu folds the just-merged #11889 rail control into this slim-bar PR at the owner's request; its explicit replacement and mouse/touch target-size differences are recorded above. It retains the existing saved-mode preference and per-game Manual mana override rather than adding another settings authority (`PriorityModeChip.tsx:45–49,129–132,149–156`).

The shared menu correction isolates Escape capture from Tab handling so the bar can contain Escape without breaking the stack menu's focus routing. The preview store accepts a per-surface minimum dwell so an already-open preview cannot bypass the slim hand's hover wait.

## Validation Failures

Current-head validation and final review: TBD. This draft records source/test coverage, not a fresh pass result or new owner approval.

## CI Failures

Current-head CI status: TBD. The earlier stack-menu focus failure is addressed by the Escape-only capture change and the existing exact Shift+Tab regression; no fresh green CI result is claimed here.
