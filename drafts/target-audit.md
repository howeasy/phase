# Entry 14 target audit

Status: source audit and proposed corrections; **not a browser-certified pass**. Main reference: `ccfbb16b61`, using the supplied `/storage/projects/anim-w/e14-chips/_ref/main/` copies. No historical Git commands were used. The supplied copies cover the named HUD/control surfaces, not an exhaustive `ccfbb16b61..HEAD` file manifest. Exact rendered sizes, clipping and occlusion remain unverified until the browser gate runs.

## Units and scaling

Dimensions below are CSS layout pixels at the default 16px root and default Flex Layout scale. `S = max(1, min(viewportWidth / 1920, viewportHeight / 1080))` (`client/src/utils/screenScale.ts:1-5`). Thus S is 1 through 1920x1080, 4/3 at 2560x1440, and 2 at 3840x2160. The branch zooms the local HUD by S (`client/src/components/hud/PlayerHud.tsx:226-230`); main's supplied PlayerHud has no such zoom. Its 44px targets therefore become 58.67px / 88px at those larger sizes, not smaller targets. ActionRail remains subject to its independent saved Flex Layout transform. Arbitrary user-resized widgets are not certified here.

`--corner-scale = 1 + (S - 1) * 0.6` is declared at `client/src/index.css:152`, but the source search found no consumer in `client/src`; it currently does not scale these controls. Do not infer target size from that variable's value. Menu rows match the trigger's actual scale through PopoverMenu (`client/src/components/menu/PopoverMenu.tsx:376-385`). `touch-tablet` means coarse pointer AND both axes at least 700px (`client/src/index.css:17-19`).

The old mode segments' 32px minimum height plus their outward pseudo-element padding produce the 44px gate; counting only painted rectangles would miss that. The old Manual button also has a real `::before` hit extension. Formula values below include it. Font-dependent dimensions are formulas, not fabricated measurements.

## Comparison table

`main:` paths refer to the supplied main-reference tree. Branch references identify the after-change implementation; before values were read before editing.

| Control | Size on main | Branch before this fix | After this fix | Evidence / file:line |
| --- | --- | --- | --- | --- |
| Mode selector (selection function) | Four segments, each tested for >=44x44 on mouse and touch; widths depend on the rail | Mode opener 28x28 mouse, 44x44 coarse; menu rows >=44 high | Opener >=44x44 on both pointers; menu rows remain full menu width and >=44 high. The selection itself moved into the approved menu, not into the opener | main:client/src/components/controls/PriorityControl.tsx, `segmentHitArea`; main:client/e2e/priorityControlTargets.spec.ts:199-307; client/src/components/controls/PriorityModeChip.tsx:34-37,91,128-142 |
| Mode information function | 16x16 painted badge; rightward pseudo extension, documented viewport-clipped reach approximately 23–27x17, not a certified 44px target | Explanation on opener description and in the menu; opener 28x28 mouse | >=44x44 opener, explanations in >=44px-high menu rows | main:client/src/components/controls/PriorityControl.tsx, info button; main:client/e2e/priorityControlTargets.spec.ts, badge clipping comment; client/src/components/controls/PriorityModeChip.tsx:74-81,128-142 |
| Manual mana | Intrinsic label width +32 hit width (16 padding +16 pseudo extension); approximately 35 hit height (15 line +4 padding +16 pseudo extension) | 28x28 mouse /44x44 coarse, including a width regression versus the old text pill | >=44 high; width max(44, old label width +32), preserving the old horizontal hit extent rather than merely replacing it with 44 | main:client/src/components/board/ManualManaToggle.tsx; client/src/components/controls/PriorityModeChip.tsx:148-168 |
| Mode / Manual spacing | Separate former controls | 2px mouse gap between 28px targets; coarse adjacent 44px boxes with 4px face gap | Adjacent non-overlapping in-flow boxes; 28px faces with 2px mouse /4px coarse face gap. Manual's extra intrinsic width extends outward, not toward the mode face | client/src/components/controls/PriorityModeChip.tsx:34-37,62,91,156-167; client/e2e/priorityControlTargets.spec.ts:218-222 |
| Inactive desktop phase stops | 32x32 (`lg:h-8 lg:w-8`) | 28x28 mouse; coarse 28px face plus `before:-inset-[9px]` =44px after accounting for 1px borders | In-flow 44x44 on both pointers, 28px inset face; no overlapping pseudo hit extensions | main:client/src/components/controls/PhaseStopBar.tsx, PhaseDot; client/src/components/controls/PhaseStopBar.tsx:221-296 |
| Current desktop phase stop | Same 32x32 phase button on main | 104x28 named tile, shrinkable; coarse pseudo extension | At least 44x44, nominally 120x44 with a 104x28 named face; label may truncate but hit box cannot shrink below44 | client/src/components/controls/PhaseStopBar.tsx:224-228,259-266 |
| Phase stops inside bar menu | Main stop controls inline, 32x32 on desktop | Same 28px mouse /44px coarse pseudo targets | In-flow44x44, wrapping inside the menu | client/src/components/hud/PlayerBar.tsx:497-509,533-551; client/src/components/controls/PhaseStopBar.tsx:332-349 |
| Bar stop-settings / More trigger | New navigation replacing access to previously inline controls | 28x28 mouse;44x44 coarse pseudo target, with potential clipping / neighbouring pseudo overlap | In-flow44x44 on both pointers; removed old hit-extension spacing workarounds | client/src/components/hud/PlayerBar.tsx:397,480,495,531,565 |
| Primary pass / Begin Combat, tight rail | >=192 width at desktop; base minimum36 height | Tight rail overrides width to96; height44 or48 | Restored >=192 width; desktop >=44 height (tight parent still48). Tight column widened from200 to240 so the preserved widths can wrap without exceeding the column | main:client/src/components/board/ActionButton.tsx:302; client/src/components/board/ActionButton.tsx:302; client/src/pages/GamePage.tsx:2016,2041 |
| Secondary pass, tight rail | >=128 width; base minimum36 height | Tight rail overrides width to72; height44 or48 | Restored >=128 width; desktop >=44 height (tight parent still48) | main:client/src/components/board/ActionButton.tsx:303; client/src/components/board/ActionButton.tsx:303 |
| Undo | Intrinsic label/icon width, `px-2.5 py-1 text-[11px]`; no44px mouse guarantee | Same button classes; branch adds44px-high outward tablet target at parent | Unchanged by this fix; no direct size reduction established. Moving neighbours and clipping still require browser proof | main:client/src/components/board/UndoButton.tsx; client/src/components/board/UndoButton.tsx:18-21; client/src/components/hud/PlayerHud.tsx:209-215 |
| Sandbox life-correction trigger | Development-only; supplied reference set has no component copy | Shares side-controls tablet hit extension | Not changed; main comparison unverified | client/src/components/hud/PlayerHud.tsx:209-217; client/src/components/board/SandboxLifeCorrection.tsx:120-121 |
| Hand | Intrinsic width, `py-1`; desktop `px-3.5 py-1.5 text-[11px]` | Same classes plus tablet min-height44 | Unchanged by this fix; direct sizing retained, tablet height increased in branch | main:client/src/components/hand/HandBadge.tsx; client/src/components/hand/HandBadge.tsx:24-26 |
| Mobile phase-settings opener | Intrinsic label/icon width and `py-1`, no44px minimum | Same sizing; now has mode/Manual neighbours | Not changed; source sizing retained. Occlusion by the larger replacement chip row is unverified | main:client/src/components/controls/MobilePhaseChip.tsx; client/src/components/controls/MobilePhaseChip.tsx:71-100; client/src/components/board/ActionRailStatusRow.tsx:55-58 |
| Opponent focus tabs | Content-sized; compact avatar24px; comfortable avatar32px/40px with container queries | Tab padding/min/max widths and avatar dimensions retained; branch adds HUD zoom and changes name/life layout | Not changed; exact content-dependent before/after height is **unverified**, particularly the new life-bar negative margin | main:client/src/components/hud/OpponentHud.tsx:873,1049-1051; client/src/components/hud/OpponentHud.tsx:1008,1044-1050,1168-1170 |
| Opponent follow / density buttons | Follow28x28 compact /36x36 comfortable; density36x36 | Same size classes, HUD zoom may enlarge them | Unchanged; no direct size regression found | main:client/src/components/hud/OpponentHud.tsx:445,498; client/src/components/hud/OpponentHud.tsx:503,562 |
| Opponent kick / Aura badge | Kick16x16; Aura20px nominal minimum | Same size classes | Unchanged; no new44px promise for controls that main itself kept smaller | main:client/src/components/hud/OpponentHud.tsx:817,975; client/src/components/hud/OpponentHud.tsx:980,1094 |
| Local player-target button / avatar hover region | Main target is the entire content-sized HudPlate; with a desktop avatar the plate is >=70 high (56 avatar +12 vertical padding +2 border). Avatar itself48x56 | Slim bar targets only the identity cluster; avatar34x40, or hidden in collapsed layout. New bar is54 high, so this is **not equivalent to main's full target rectangle** at S=1 | **Not restored**: exact old width is content-dependent; expanding the cluster over phase / mode buttons would create prohibited overlaps. Requires a layout-level resolution, not a blanket44px assertion | main:client/src/components/hud/HudPlate.tsx:75-78,89-95,179; client/src/components/hud/PlayerBar.tsx:402-465; client/src/components/hud/HudPlate.tsx:219-225 |

## Reach gate changes

`client/e2e/priorityControlTargets.spec.ts:199-252` now exercises both pointer types, seats2/3/4, and 744x1133,1133x744,768x1024,1024x768,820x1180,1180x820,1024x1366,1366x1024,1440x900,1920x1080,2560x1440,3840x2160. It uses the existing `expectReach44` for the chips, menu rows, desktop phase tiles, their overflow triggers and menu stop controls, and desktop pass controls. It also checks adjacent chip target boxes, the28px face ratio/gaps, and restored pass widths. Existing tablet Undo checks remain. The shared helper tests both pseudo-elements and physical screen geometry, including zoom (`client/e2e/hitTargetReach.ts:19-58`).

## Unsettled rows / risks

- The full player-target rectangle and avatar hover region are smaller at ordinary desktop scale. This is separate from the approved PriorityControl replacement; it cannot be honestly marked preserved merely because its new button exceeds44px.
- Content-dependent opponent-tab height has not been compared in a browser.
- Narrow desktop plus the20rem open log needs explicit proof: preserving the pass widths and all non-overlapping targets reduces the remaining slim-bar slot. The collapsed layout has no further degradation step. Do not merge on source arithmetic alone (`client/src/pages/GamePage.tsx:1954-1960`; `client/src/components/hud/PlayerBar.tsx:47-57,397-408`).
- Source formulas are not proof that every pixel lands on its intended control. Viewport clipping, piled-card neighbours, focus transitions and custom saved widget scales require the real surface.
- The supplied main copies are not a complete historical diff manifest. No claim of exhaustive historical coverage is made.

## Verification handoff

Use the project's production WASM/browser fixture, not static HTML with hand-copied styles. Relevant focused checks are `pnpm exec playwright test e2e/priorityControlTargets.spec.ts`, plus the affected `slimBar.spec.ts` and `passButtons.spec.ts` cases and the `PriorityModeChip.test.tsx` component test. Browser execution and exact exit status are reported in the peer reply; this document does not claim they passed.

### Verification availability

The post-edit unit/browser verification request was rejected by the tool layer: `Tool "bash" requires approval but no interactive UI available.` Neither check started; neither has an exit code. Results are **unverified**, not failing test results:

```text
pnpm exec vitest run src/components/controls/__tests__/PriorityModeChip.test.tsx src/components/controls/__tests__/PhaseStopBar.test.tsx src/components/hud/__tests__/PlayerHud.test.tsx
pnpm exec playwright test e2e/priorityControlTargets.spec.ts e2e/slimBar.spec.ts e2e/passButtons.spec.ts --grep 'mouse target reach.*1440x900 with 2 seats|touch target reach.*1024x768 with 4 seats|buttons beside the bar stay clickable at 1024x768|1440px.*en: with a populated hand' --reporter=line
```

The language-server reference requests also reported that no TSX language server was available. No actual page screenshot or pointer probe was obtained. These changes are a reviewable proposal, not verified merge-ready code.
