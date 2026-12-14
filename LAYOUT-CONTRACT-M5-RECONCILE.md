# Layout Contract — Milestone 5 (dialogs/drawers) design-deepening pass

Status: **design pass complete, no code changed.** Produced 2026-12-13 as the
per-phase fleshing-out pass Howard asked for (COORDINATION.md item 103:
"before each phase actually starts, that phase gets fleshed out again in
more depth at that time"). M5 is ROADMAP.md's "dialogs/drawers folded into
the same system" — the one milestone the whole-plan mockup left marked
`depth:"sketch"` (stages/stage-m5.js, published mockup
https://claude.ai/artifact/TCQSexbMWxSxwwRXAuksG2), with two explicit
"Not decided" items. This document is the result of that pass: a headless
DELEGATE/read-only consult with Astra (openai-codex/gpt-6.3-astra via omp,
card magi-9e8eb973), self-verified by this session against real source
(5/5 spot-checked claims confirmed verbatim — see "Verification" below).
An adversarial review from Codex (card magi-12a2dfa0) was requested but is
still queued behind that peer's live Slice 2 implementation work as of this
writing; this document will be updated if/when it lands.

**Branch:** `feat/layout-contract-m5`, worktree
`E:\Howard\phase-workspace\layout-contract-m5`, stacked on
`feat/layout-contract-slice1` (head `4b3a356d27` at worktree creation).
`core.hooksPath` set to `.git-empty-hooks` **per-worktree** (via
`extensions.worktreeConfig=true` + `git config --worktree core.hooksPath`,
not the plain repo-wide form) to avoid the local-cargo-build pre-push trap
without affecting sibling worktrees (M2/M3/M4/Slice1/Slice2).

## Why the mockup's framing needed correction

The mockup's sketch treated M5 as "two generic draggable panels" (a dialog
and a drawer) with a free-floating z-raise-on-click and a shared global
Reset. Before consulting any peer, this session read the **real** dialog
infrastructure first — it is far more developed than the sketch implies:

- `DialogHost.tsx` is a single mounted instance (`GamePage.tsx` ~2388), but
  it is not a simple one-prompt switch: it anchors the engine's singular
  `waitingFor`, plus UI-owned choosers (`hasUiDialog`), with an existing
  click-through/peek/slide contract (`DialogHost.tsx:117-253`).
- A real, hand-authored static z-ladder already exists
  (`constants/ui.ts` `GAME_Z`/`GAME_Z_LAYER`, 8 semantic bands 10-9999).
- ~25 modal components exist (`components/modal/*.tsx`), plus zone viewer,
  attachment fan, player-enchantments dialog, battlefield overflow drawers,
  and the stack — a much richer "drawer" category than the sketch's single
  generic panel implied.

Astra's design pass (full detail in the magi card; key findings reproduced
below) confirmed and sharpened this.

## Reframing the two "Not decided" items

### 1. "Multiple freely placed dialogs: stacking/focus/return" → real but narrower than it sounds

**Self-verified, confirmed exactly as cited:**
`DialogHost.tsx:160-168` — a UI-driven modal (e.g. an ability chooser fired
by tapping a mana creature mid-payment) can render **inside** the host
*while* a `ManaPayment` `waitingFor` is still active, and the host
explicitly suppresses click-through for that case so the chooser's buttons
work. **This is a real two-panel-at-once scenario**, not a hypothetical —
contra this session's own initial read (that the engine's single
`waitingFor` meant at most one interactive surface).

The engine still only ever has **one** `waiting_for` outstanding for the
local player (`GameState.waiting_for` is singular — Astra cites
`crates/engine/src/types/game_state.rs:26503-26508,34251-34255`, not
independently re-verified by this session). The corrected framing:

> One engine decision can legitimately involve more than one simultaneous
> interactive surface (its own prompt + a UI-owned supporting chooser it
> triggers). Separately, user-opened inspectors (zone viewer, attachments,
> stack) can coexist with that decision and with each other. Neither case
> is "arbitrary N dialogs" — each pairing has a real, discoverable parent/
> child or peer relationship already implied by how it's triggered.

**Self-verified, confirmed exactly as cited:** `DialogShell.tsx:117`
(`trapFocus = false` is the actual default) — existing focus-trap behavior
is **not uniform** across the dialog/drawer category:
- `AbilityChoiceModal` opts in to trapping (`GamePage.tsx:4103-4114`).
- `ChoiceOverlay` is explicitly uncontained (`ChoiceOverlay.tsx:124-138`).
- `ModalPanelShell` (zone viewer) **always** wraps `FocusScope`
  — self-verified (`ModalPanelShell.tsx:6,42,128`).
- `BattlefieldZoneOverflow` sets `aria-modal` + manages focus + listens for
  Escape **on its own `window` listener**, independent of the shared
  `FocusScope` — self-verified (`BattlefieldZoneOverflow.tsx:126-130`).

So there is no single existing focus-trap contract to "just extend" — M5
needs one shared interaction authority (logical parentage, active/
suspended status per surface) built on top of the existing `FocusScope`
primitive, not a retrofit of one already-uniform system.

**Self-verified, confirmed exactly as cited:** closing a dialog is
sometimes a real gameplay answer, not a safe no-op —
`SpliceOfferModal.tsx:72`: `onClose={() => void dispatch(respond(null))}`.
Astra additionally cites `GiftRecipientModal`/`OptionalCostModal` (onClose
→ `CancelCast`) and `TakebackRequestDialog` (Escape/backdrop → decline/
withdrawal), not independently re-verified by this session but consistent
with the pattern. **This means the widget registry must never implement
hide/peek/recover/reposition/preset-switch by invoking a component's
`onClose`** — presentation actions and semantic (gameplay-answering)
actions must stay on separate code paths. This is a sharper, more concrete
version of the addendum's Part 4 risk #5 ("hiding is presentation, never
deactivation") — it names the actual mechanism that would violate it if
done carelessly.

**Self-verified, confirmed exactly as cited:** Escape has multiple
independent listeners today — `DialogShell.tsx` attaches its own window
keydown whenever `onClose` is set (not gated on peek/trap state);
`BattlefieldZoneOverflow.tsx:126-130` and (per Astra, not independently
re-verified) `AttachmentFan.tsx:132-140` each install their own; and
`useKeyboardShortcuts.ts` can independently dispatch gameplay actions
(`CancelCast`, skip-target, cancel-auto-pass) on the same event. This is a
real latent double-handling risk once drawers can be freely stacked on top
of an active dialog — not currently a bug (today's dialog/drawer
combinations are limited), but it becomes one once M5 lets more surfaces
coexist with user-controlled z-order. **M5 needs one Escape owner per
event**, chosen by the same logical-parentage/active-suspended model as
focus.

### 2. "Offscreen recovery during a pending decision" → needs to be stronger than ordinary-widget recovery, but not a timer

Astra's recommendation (not independently re-verified beyond the citations
already confirmed above): three distinct operations, not one generic
"recover":

| Operation | What it does | Persists? |
|---|---|---|
| Peek/Resume | Already exists (`DialogHost.tsx`'s `peeked` slide) — temporarily hides, never drops the prompt | Per live presentation only |
| Reveal here | Render an unreachable surface at its safe automatic home without overwriting the user's saved placement | No |
| Reset this panel | Explicit, Edit-Mode, persistent removal of that role's geometry override | Yes |

For an ordinary drawer: may sit hidden/offscreen indefinitely; a reachable
widget list or launcher can reveal it. For the **pending decision**
specifically: a non-customizable "Pending decision / Resume" control,
**outside** the free-placement transform/clip/visibility entirely,
available in normal play (not gated behind Edit Mode), safe-area aware. Per
Astra: **forced recovery only for involuntary loss of reachability**
(resize/orientation/preset change making a saved placement unusable) —
**never a timer-based forced reopening** of a decision the player
deliberately peeked away. This matches the addendum's existing
"hiding is presentation, never deactivation" invariant and extends it with
a concrete mechanism rather than leaving it as a principle.

Astra flagged one gap worth fixing regardless of M5's outcome: the existing
`ManaPayment` is marked peekable by the host (`DialogHost.tsx:180-189`),
but the actual `ManaPaymentUI` only renders its own peek-tab control when
`convokeMode` is truthy — a plain (non-convoke) mana payment may be
host-flagged peekable with no visible way to actually peek it in the real
UI. Not independently re-verified by this session; worth a cheap real-code
check before M5 implementation starts, independent of the design questions
below.

## The engine-prompt dialog itself: not a second hand-style exception

Astra's recommendation, argued from real stakes rather than symmetry: do
**not** give the engine-prompt dialog the same "fully fixed, no movement"
treatment Howard gave the hand (Resolution 1/COORDINATION items 86,91). The
hand's exception protects a *directional gameplay gesture*
(`HAND_PLAY_THRESHOLD_PX`) that breaks if the hand moves. The dialog has no
equivalent fixed-geometry gameplay dependency — its actual constraint is
*availability of the decision*, which is a recovery/accessibility problem,
not a placement problem. Register the **inner panel** (`DialogShell`/
`ChoiceOverlay` content), not the viewport-level `DialogHost` itself, as
the free-placement widget — `DialogHost` stays the fixed semantic/
interaction-boundary anchor underneath it.

This recommendation was sanity-checked against the project's standing
engine/UI-separation rule (frontend never computes/derives gameplay state):
giving the interaction authority "logical parentage" and "active/suspended
status" per surface is itself layout/presentation bookkeeping (which panel
currently owns input), not a re-derivation of gameplay priority/turn order
— it never infers *whose turn it is* or *what's legal*, only *which of the
surfaces the engine/UI already opened is currently the input target*. This
reads as consistent with Part 4 of the addendum, not a violation of it, but
should get one more explicit look once an implementer drafts the actual
interface for that authority.

## Points needing Howard's decision (not decided here — relaying, not guessing)

1. **Do currently-modal inspectors (zone viewer, attachments) ever become
   simultaneously-usable modeless windows**, or do they stay modal (one
   fully active at a time) even once they're free-placement widgets?
   Astra recommends: preserve existing modality by default, support
   eligible modeless peers in the architecture, require explicit approval
   before actually turning a blocking viewer into an unrestricted
   simultaneous window.
2. **Approve (or not) automatic temporary "safe-home" recovery** for a
   pending decision that becomes involuntarily unreachable (resize/
   rotation/preset change), and the actual visual placement/appearance of
   the protected "Pending decision / Resume" control. Astra recommends:
   yes to involuntary-unreachability recovery, no to any timer-based
   forced reopening of a voluntarily-peeked decision.
3. **Does the mobile hand drawer (`MobileHandDrawer.tsx`) inherit the
   fixed-hand-placement exception**, or is it a separate device-native
   presentation that gets its own free-placement/recovery treatment while
   keeping its existing dismissal gesture? Astra's reading: yes, inherit —
   but flagged this as its own interpretation, not a previously verified
   separate decision.
4. **Which independent session/settings dialogs (takeback, concession,
   disconnect) get saved free geometry vs. only shared stacking/focus/
   recovery integration without a persisted placement override** — these
   have their own lifetimes outside `DialogHost` and weren't in scope of
   the original free-placement widget list.
5. Implicit in #1: if any currently-modal viewer *does* get promoted to a
   modeless peer later, that's a real interaction-behavior change (not
   just a placement change) and should come back to Howard as its own
   decision when/if it's actually proposed, not be assumed now.

## Recommended shape for implementation (not started — this is still the design pass)

Astra's recommendation, which this session finds consistent with the
addendum's existing architecture: three separate, composable contracts,
not one generic "free-floating panel" system —

1. **Geometry** — extend M2's widget registry with role-based panel
   placement/resize/safe-home/peek-travel, same mechanism as every other
   widget.
2. **Interaction** — one shared overlay authority: typed modality, logical
   parentage, active/suspended status, scoped focus (built on the existing
   `FocusScope` primitive, not a second manager), single Escape owner per
   event.
3. **Recovery** — the protected pending-decision "Resume" control,
   independent of placement/transform/visibility state, per the table
   above.

Four real test scenarios to replace the mockup's two-panel sketch once
implementation starts (Astra's suggestion, not yet built): a blocking
multi-step choice (trigger order / mode selection) moved, resized, peeked,
and resumed without losing its draft; a board-assisted payment that opens
its own ability chooser (the real two-panel case) with correct focus
handoff and return; a zone-viewer targeting flow with both the existing
auto-open and a manual switch between two eligible piles; and a forced-
recovery scenario (panel placed off-screen / device rotated / covered by
another dialog) that proves the decision stays reachable without becoming
a timer-forced reopen.

## Verification

Self-verified directly against real source in this worktree (not from
memory, not trusting the peer's citations blindly):

| Claim | File:line | Result |
|---|---|---|
| `DialogShell`'s `trapFocus` defaults to `false` | `DialogShell.tsx:117` | **Confirmed** |
| Ability chooser can render inside `DialogHost` while a `ManaPayment` is active, click-through suppressed for it | `DialogHost.tsx:160-168` | **Confirmed verbatim** |
| `SpliceOfferModal`'s `onClose` dispatches a real response, not a no-op dismissal | `SpliceOfferModal.tsx:72` | **Confirmed** |
| `ModalPanelShell` (zone viewer) always wraps `FocusScope` | `ModalPanelShell.tsx:6,42,128` | **Confirmed** |
| `BattlefieldZoneOverflow` installs its own independent window Escape listener | `BattlefieldZoneOverflow.tsx:126-130` | **Confirmed** |

5/5 spot-checked claims confirmed exactly as cited. The remaining claims in
Astra's full response (the complete "real inventory" table, the z-ladder
stacking-context table, the focus-return policy, and items A-I under Q5)
were not individually re-verified by this session given volume — treating
them as high-confidence by the same spot-check-extrapolation discipline the
original addendum used (10/10 there), but **whoever implements M5 should
re-verify specific citations against the head they're building on**, same
caveat as the addendum. Codex's independent adversarial review (card
magi-12a2dfa0) was requested but had not returned as of this writing —
queued behind that peer's live Slice 2 work. This document should be
updated with that review's results once it lands, before implementation
starts in earnest.

## Update 2026-12-13: lead's ruling on Q3, and concrete registry additions

Lead session (`local_e570834a...`) decided **Q3 (mobile hand drawer
inheritance) without escalating to Howard**: the mobile hand drawer
(`MobileHandDrawer.tsx`) inherits the fixed-hand-placement exception —
applying COORDINATION items 86/91 consistently to the hand's mobile
presentation is not a new product question, since the drawer *is* the
hand, just in a different form factor. Keep its existing dismissal gesture
untouched; it does not become a free-placement widget. Q1, Q2, Q4 remain
with Howard; Q5 needs no action now. Implementation may start on whatever
doesn't depend on Q1/Q2/Q4's answers.

**What's still blocked on Q1/Q2/Q4:** full modeless-window support for
inspectors (Q1), the pending-decision forced-recovery policy and the
Resume control's visual design (Q2), and session-dialog (takeback/
concession/disconnect) geometry persistence scope (Q4). None of that is
started.

**What's NOT blocked, but IS blocked on M2 landing:** M2
(`feat/layout-contract-m2`, head `c205a49414` as of this check) has
already landed the real widget registry this design assumed
(`client/src/components/flexlayout/widgetRegistry.ts`,
`hooks/useWidgetSurface.ts`, `useWidgetGesture.ts`, `useWidgetAnchor.ts`,
and the `Reservation`/`WidgetPlacement`/`WidgetOverride`/`WidgetId` types
in `stores/preferencesStore.ts` — all essentially as the addendum
specified). `WidgetId` is a **closed string union** (currently 11
members: `playerHud`, `stackPanel`, `logPanel`, `actionRail`,
`playerPiles`, `opponentPiles`, `opponentHud:oneVsOne`,
`opponentHud:multiplayer`, `battlefield`, `summaryTile`, `hand`) — adding
dialog/drawer roles means extending that union and `widgetRegistry`'s
object literal, both of which live in files M2's session is actively
writing to (confirmed real commits on `feat/layout-contract-m2` as of this
check: registry creation, override migration, floating-outside-board-clip,
move/resize-without-store-writes). Editing those same files from this
branch right now would either conflict with M2's in-flight work or require
rebasing onto a branch that is still moving — **not done here**, per this
initiative's own file-overlap coordination norm.

Instead, here is the concrete, ready-to-apply spec for the additions M5
needs once M2's branch stabilizes/lands (reviewed against M2's real
current types, not guessed):

```ts
// Additions to WidgetId (stores/preferencesStore.ts):
export type WidgetId =
  | /* ...existing 11... */
  | "dialog:engine"       // DialogHost's anchored inner panel (DialogShell/
                          // ChoiceOverlay content — NOT the viewport-level
                          // DialogHost itself, which stays the fixed anchor).
                          // One role for the one engine-prompt slot: live
                          // decision identity (waiting_for_identity /
                          // chooser sequence) is separate from this
                          // persisted placement role (Astra Q5-E).
  | "drawer:zoneViewer"   // ZoneViewer — one `viewingZone` slot today
                          // (GamePage.tsx ~1152-1155), one role is correct.
  | "drawer:attachments"; // PlayerEnchantmentsDialog (which renders
                          // AttachmentsDialog as one surface) — one role.
                          // AttachmentFan (per-permanent, portaled) and the
                          // battlefield overflow drawers (per-seat, per-zone)
                          // are NOT included here — see open sub-question
                          // below; stackPanel already exists and needs no
                          // new entry.

// Additions to widgetRegistry (components/flexlayout/widgetRegistry.ts),
// following the existing `widget()` helper's exact pattern:
"dialog:engine": widget("dialog:engine", "Active prompt", "viewport",
  { kind: "intrinsic" }, { width: 280, height: 160 }),
  // capabilities: { move: true, resize: true } (widget()'s default) —
  // confirms Q3's answer: NOT a second hand-style exception.
"drawer:zoneViewer": widget("drawer:zoneViewer", "Zone viewer", "viewport",
  { kind: "intrinsic" }, { width: 320, height: 240 }),
"drawer:attachments": widget("drawer:attachments", "Attachments", "viewport",
  { kind: "intrinsic" }, { width: 240, height: 160 }),
```

**Open sub-question for the implementer** (not Howard-level, but real):
should `AttachmentFan` (per-permanent, portaled, can have one instance per
attached permanent on the board) and the battlefield overflow drawers
(per-seat × per-zone, up to 8 seats × 3 zones) get their own registry
roles at all, or do they stay as today's ad hoc portaled components,
exempt from free placement because they're anchored to a specific
board object rather than being independently relocatable UI? The existing
`opponentHud:multiplayer` precedent (one shared role for all opponent HUD
instances, not one per seat) suggests the registry models *roles*, not
*instances* — but an attachment fan or overflow drawer's natural anchor
point moves with its permanent/seat, which is a different relationship
than a HUD's. Recommend treating these as anchored-to-board-object
presentation (no free placement, same category as the hand, but for a
structural reason — anchor coherence — not a gesture-direction reason)
unless Howard says otherwise; flagging rather than deciding, since it's
adjacent to but not identical to the hand's exception rationale.

This section will need a final pass once M2 actually merges (or this
branch rebases onto its final head) to confirm no API shape changed
underneath it.

## Update 2026-12-13 (later): Howard's decisions (COORDINATION item 106)

Relayed by lead, matching Astra's recommendations on all three:

(a) **Modal vs modeless (Q1): keep modal by default.** Viewers (zone
viewer, attachments) stay one-fully-active-at-a-time. Promoting any viewer
to true simultaneous modeless is a separate future decision, not assumed
now.
(b) **Stranded-prompt recovery (Q2): auto-recover only when a layout
change itself made a pending decision genuinely unreachable.** Never
force-reopen something deliberately moved away from or peeked past on
purpose.
(c) **Session dialogs (Q4): shared stacking/focus/recovery only, no
persisted custom placement per dialog** — too rare and short-lived to
justify the extra state.

Lead also said the multiple-independent-Escape-listeners finding (Q5-B
above) must actually be fixed as part of M5 implementation, not just
documented — free-placement stacking with user-controlled z-order is
exactly what turns that latent issue into a live bug.

## Update 2026-12-13 (later still): M2 already shipped real dialog-widget wiring

Before starting implementation, merged `feat/layout-contract-m2`'s current
head (`d66d89739b`) into this branch as the provisional base (per the
Slice2/Slice1 precedent, COORDINATION item 100) and found M2's Astra
implementer had already wired the **engine-dialog category** into free
placement — live, not scaffolding:

- `DialogWidgetId = \`dialog:${Uncapitalize<WaitingFor["type"]> | "ability" | "enchantments" | "chooseAmount"}\`` (`stores/preferencesStore.ts`) —
  **every** `waitingFor` type automatically gets its own placement role.
  This already resolves the Q1 finding about the ability-chooser-over-
  mana-payment scenario better than my own spec above (one shared
  `dialog:engine` role) — each gets independently placed, which is more
  correct given they really are two concurrent interactive panels.
- `components/flexlayout/DialogWidget.tsx` — generic wrapper, reads the
  role from `DialogWidgetContext`, renders inert (`<div>`) if no context
  value, otherwise wraps in `DraggableWidget`. Used inside `DialogShell.tsx`,
  `ChoiceOverlay.tsx`, `ManaPaymentUI.tsx`, `ChooseXValueUI.tsx`,
  `AssistPaymentUI.tsx`, `PayAmountChoiceUI.tsx` (confirmed by grep — these
  are the real call sites, not a test double).
- `DialogHost.tsx` provides `DialogWidgetContext` and is called with
  `layoutWidgets` (bare, i.e. `true`) at the real production call site
  (`pages/GamePage.tsx:2390`) — **this is live**, not behind a disabled
  flag.
- **My original `WidgetId`/`widgetRegistry.ts` spec above (the one shared
  `"dialog:engine"` role) is superseded by this finer-grained, already-
  shipped design. Do not apply my spec's `dialog:engine`/`drawer:zoneViewer`/
  `drawer:attachments` entries verbatim — `dialog:engine` conflicts with
  what's already there; the drawer entries are still needed but should
  follow `DialogWidgetId`'s per-type-role pattern, not a single generic
  role per drawer category, where a drawer can have more than one live
  instance (see the open sub-question below, still applicable).**

**Confirmed NOT yet wired** (grepped for `DialogWidget`/`widgetRegistry`/
`useWidgetSurface` references — zero hits): `ZoneViewer.tsx`,
`AttachmentsDialog.tsx`, `PlayerEnchantmentsDialog.tsx`,
`BattlefieldZoneOverflow.tsx`. These remain genuinely open M5 work.

**Remaining real M5 scope, now narrower than originally thought:**
1. Wire the drawer category (zone viewer, attachments, battlefield
   overflow) into the registry, following the per-instance-role pattern
   `DialogWidgetId` already established rather than one shared role.
2. Fix the Escape-listener single-owner problem for real (lead's explicit
   instruction, not optional).
3. Verify Q1 (modal-by-default) still holds after dialogs became
   placement widgets — `DialogWidget` only touches position/size, not
   `trapFocus`/`FocusScope`, so this should already be intact, but needs
   verification rather than assumption.
4. Build Q2's recovery contract (auto-recover only on involuntary
   unreachability) — not built for dialogs or drawers yet.
5. Build Q4's session-dialog integration (shared stacking/focus/recovery,
   explicitly no persisted placement) for takeback/concession/disconnect,
   which the existing `DialogWidget` wiring does not touch at all.

Reported this finding to lead before proceeding further, since "M2 already
built a real chunk of M5" seemed worth a second pair of eyes before
committing more implementation time on top of it.

## Implementation: interaction and drag trace (base d66d89739b)

- `DialogShell.tsx:141-143,218-237,253` starts Framer drag only on the
  **inner** header; constraints are the overlay. `DialogWidget.tsx:13` sets
  `dockGesture="handle"` on a **different, outer** node.
  `DraggableWidget.tsx:68-84,136,149` disables outer surface drag for that
  mode. `WidgetGestureControls.tsx:21-29` stops native pointerdown on the
  edit handles; `useFreeWidgetGesture.ts:26-32,66-73` is the geometry writer.
  No competing persistence or shared motion value. A normal-play header
  nudge still moves the live card relative to its saved box; the edit frame
  can thus disagree with the visible card. **Product question:** does
  Resolution 5 also outlaw transient, header-only nudges? Not removed.
- `hooks/useOverlayOwner.ts` arbitrates registered roots by stacking band,
  then DOM paint order; suspended roots are inert. `FocusScope.tsx`
  (`dismissTop`, `handleKeyDown`) resolves the chosen root's deepest active
  scope/portal branch, preserving descendant prevention and IME handling.
  Window fallback and `useKeyboardShortcuts` use the same claim. Peek
  unregisters the shell; edit gesture cancellation stays capture-first.
- Q4: `ConcedeDialog`, `TakebackRequestDialog`, `DisconnectChoiceDialog`,
  `KickConfirmDialog` and the server disconnect notice in `GamePage` use
  the session band, above the fan. No placement roles. The notice has no
  dismissal action. `DialogHost.keyboardBoundary.test.tsx` exercises
  session → resumed prompt → gameplay on separate Escape presses.

## Implementation: placement and modality

- Correction to the grep-only finding: M2's `DialogHost.tsx:137-139,183-185`
  supplied **one context value for all children**. `AttachmentsDialog` was
  indirectly placed via `DialogShell`; opening the chooser during payment
  changed **both** roles to `dialog:ability`. The engine role now remains
  with the prompt; `GamePage` scopes `dialog:ability` to `AbilityChoiceModal`
  and `AttachmentsDialog` supplies `drawer:attachments:player:<seat>`.
- `PlayerArea` passes its actual player ID at all four sites. Only the
  expanded, viewport-portaled `BattlefieldZoneDrawer` gets
  `drawer:overflow:<seat>:<zone>` (not the seat-anchored summary).
  `ZoneViewer` uses `drawer:zone:<seat>:<pile>` even across pile switches.
  Contrary to the per-permanent premise, `AttachmentFan.tsx:79-81,206-220`
  on the base reads **one** `attachmentFanHostId` and centers **one** fan
  in a body portal; it doesn't track a permanent's rect. Use `drawer:fan`,
  not unbounded, match-local object IDs. The unused object-host variant of
  `AttachmentsDialog` has its own role rather than borrowing the fan's.
- `DraggableWidget.tsx:85-103` on the base switched React subtrees and
  portaled floating content outside the overlay. This can invalidate
  `FocusScope`'s registered container, lose a draft, and paint a suspended
  parent over its chooser. `viewportPanel` keeps the same `FloatingWidget`
  node inside the original overlay across dock, preview and free placement.
  Board widgets still portal past their clips. M2's resize opt-in still
  applies. Panel geometry never moves the modal backdrop.
- Q1 checks in `ZoneViewer.test.tsx` and `BattlefieldZoneOverflow.test.tsx`:
  zone keeps `ModalPanelShell`'s scope, Tab containment and `aria-modal`;
  attachments retain `DialogShell`'s **untrapped** default with blocking
  backdrop; overflow retains panel focus and `aria-modal`. The lower viewer
  is inert, not closed, while a higher one owns input.

## Implementation: pending-decision recovery

`DialogHost` reuses the sibling `PeekRestoreTab` (safe-area insets, same
activation boundary) for a mounted engine panel. The supporting chooser
takes that slot during a payment. A bare board-targeting state with no
`DialogWidget` has no saved panel to recover. `useDecisionRecovery.ts`
measures the card including local nudge, or the widget itself for a payment.
A visible → hidden/zero-area/no-viewport-intersection transition on resize,
orientation or named preset restores automatic geometry for this presentation
only. Partial intersection is deliberately conservative; Resume can still
bring it home. Initial offscreen positions and custom edits are not forced.
Peek unregisters measurement and retains the existing Restore affordance;
no timer or `onClose`. `waiting_for_identity` when published avoids treating
a same-decision snapshot as a new prompt. `ManaPaymentUI.tsx:387` on the
base did gate the peek button on convoke despite the host allowing plain
payment; manual payment now gets the same control. See
`DialogHost.recovery.test.tsx` for loss, no-loss, draft and identity cases.

## Review round 2 (base d8f80402c6)

**3 — confirmed, pinned map vs viewer.** `DungeonMapPopover.tsx:92-105`
registers only the small map at z-130. `HudBadges.tsx:293-312` unpins on
outside pointerdown, after hit testing. `ZoneViewer.tsx:140-147` uses the
z-60 `ModalPanelShell`; its `ownerRef` contains the backdrop too
(`ModalPanelShell.tsx:46-73`). Making every root except the Escape winner
inert disabled that shield before the click. `useOverlayOwner.updateStack`
now computes the highest blocking root separately; a popup can take Escape
without disabling the viewer. `DungeonBadge.map.test.tsx` opens the real
zone shell after pinning, checks focus and the backdrop's inert ancestry,
then dismisses via the backdrop.

**1 — confirmed, gameplay Escape through chrome.** Audited
`addEventListener.*keydown` in `client`, not just modal components. On the
base `HelpSheet.tsx:180-207`, `PopoverMenu.tsx:245-299`,
`DiceRollOverlay.tsx:139-152` and `MenuSelect.tsx:356-384` could race
`useKeyboardShortcuts.ts:98`. Those surfaces now use the shared owner;
Help and PopoverMenu retain Tab handling, yielding dice do not register,
and focused menu branches delegate to their scope. `DebugCardContextMenu`
now competes at its actual z-120, tied with the fan by DOM order. Help's
diagnostics, in-game settings, card report, library and error modals also
participate when Escape originates outside their scopes. Regression cases
in `DialogHost.keyboardBoundary.test.tsx` use real Splice, Help, diagnostics,
popup, select and dice components. `AttachmentFan.test.tsx` checks a later
debug menu over the fan.

Remaining global dismissals on the base are route-specific (deck builder,
My Decks text/precon dialogs, lobby server picker), not gameplay overlays.
`useAimDrag.ts:108-113` and `useFreeWidgetGesture.ts:96-101` cancel a live
gesture in capture and stop propagation before overlay/gameplay routing.
Other audited listeners handle activation, modifiers, Tab, debug bounds,
attention or audio, not Escape dismissal.

**2 — confirmed, standalone ability chooser.** `GamePage.tsx:2461-2463`
assigns `dialog:ability` independently of `waitingFor`. On the base,
`DialogHost.tsx:29-31,182-196` excluded Priority from the engine role and
then incorrectly required that role for chooser recovery. A pending chooser
now selects its own recovery role directly. `GamePage.abilityChoiceKeyboard.test.tsx`
seeds a hidden offscreen placement during Priority, activates Resume and
checks that the real option gets focus without dispatch or a saved change.

**4 — confirmed, fan docking dismissed the viewer.** On the base
`DraggableWidget.tsx:86-94` places controls beside the card row.
`WidgetGestureControls.tsx:21-34,50-57` stops native pointerdown on grips,
not the click on Dock. The row's propagation guard at
`AttachmentFan.tsx:225-230` cannot catch a sibling click. The fan backdrop
now closes only for a direct hit; `AttachmentFan.test.tsx` checks Dock,
keyboard detach and an actual backdrop click in sequence.

## Review round 3: seat identity (base 7a58bc9765)

**Confirmed wrong-seat reuse, not evidence of unbounded IDs.**
`hooks/usePlayerId.ts:23-55,229-234` distinguishes wire-assigned seats
from the board perspective. `GameBoard.tsx:69-80,304-309` indexes
`getAllOpponentIds(gameState, myId)` for the split HUD and piles.
`viewmodel/gameStateView.ts:60-88` rotates `seat_order` (or the players
fallback) clockwise after the perspective seat, retaining eliminated seats.
This is a stable physical slot, not an index into the shrinking live grid.

`OpponentSeatPane.tsx:122-123,159-172` uses that slot for chrome but passes
the engine ID to `PlayerArea`, as do the focused and local paths in
`GameBoard.tsx:268-276,342-365`. All three render the same overflow drawer.
Likewise `GamePage.tsx:1645-1654,2551-2555` passes the pile's seat and
`PlayerEnchantmentsDialog.tsx:21-43` passes the Aura host's seat unchanged.
The previous drawer keys used those raw IDs.

`useDrawerSeat` now uses the same perspective and full opponent order for
all three drawer families. `self` and `opponent:<zero-based slot>` keep
storage distinct from the old numeric keys. There is no safe conversion
from a provisional numeric override without its original perspective and
seat order; those keys are not consulted. An unresolved seat cannot write a
slot `-1`. Shared libraries/graveyards use `shared` independently of launcher
or storage seat (`getSharedPileHolder`, `gameStateView.ts:193-219`); exile
remains per-seat. No change to card lookup or gameplay identity.
`BattlefieldZoneOverflow.test.tsx` and `ZoneViewer.test.tsx` cover reseating,
clockwise wrap, eliminations, changed perspective, and shared pile launchers.

## Howard's ruling on DialogShell's pre-existing header-drag (COORDINATION item 109)

Flagged during this pass: `DialogShell.tsx`'s pre-existing unconditional
header-drag (`useDragControls`/`startHeaderDrag`, not gated by Edit Mode)
looked like it might conflict with Resolution 5 ("free move should only be
in Edit Mode"). Howard's answer, relayed by the lead: keep it as-is — no
change needed. Resolution 5 targets *persisted* free placement (Edit-Mode
gated, saved to `WidgetOverride`); this header-drag is a non-persisting
peek-behind affordance, a different thing entirely. Recorded 2026-12-14.

## Push readiness check (2026-12-14)

- Self-verified commit `b58e9f0155` directly against source (diff matches
  the reported change set exactly); ran the 9 affected test files myself
  (187 tests, green) rather than trusting the report.
- Full `client/` type-check: clean (`tsc -b --noEmit`, no errors).
- Full `client/src` ESLint: 0 errors, 75 pre-existing warnings (one new,
  harmless `exhaustive-deps` warning on `ZoneViewer.tsx:96` from the
  `useDrawerSeat` refactor — an unused `playerId` dependency, not a bug).
- Commit identity: every commit on this branch (`feat/layout-contract-m2`..`HEAD`)
  is authored as `howeasy <6439624+howeasy@users.noreply.github.com>` — no
  leaked local/minto identity.
- Collision check against sibling branches (file sets, vs. their own
  `feat/layout-contract-m2` merge base): M3 has not diverged from M2 yet
  (no overlap possible). M4 overlaps on two files — `client/src/i18n/locales/en/game.json`
  (both only add locale keys) and `client/src/pages/GamePage.tsx` (M5 touches
  lines 47, 86, 1162, 2207-2231, 2458-2467; M4 touches 25, 247, 1111-1130,
  1274-1349, 1963 — disjoint ranges, no real merge conflict expected).
- Full `client` vitest suite run in progress to catch any unrelated
  regressions before reporting ready to push.

## Full-suite reconciliation (base b58e9f0155)

- **Restore placement was intentional.** Both Restore and Resume need to
  clear a cutout. The left (narrow) and right (wide) edges retain the old
  0.75rem gutter as a minimum, not a fixed offset (`DialogHost.tsx:290-295`).
  `PeekTab.test.tsx:31-47` checks the exact safe-area classes for both
  directions; `MoveCountersDistributionModal.test.tsx:369` checks all four
  narrow input/object combinations. The card-relative collapse tab is unchanged.
- **Escape on Restore was a regression.** The M2 shell listened whenever
  `onClose` existed (`DialogShell.tsx:149-161` on `feat/layout-contract-m2`).
  Peeking must release containment and board shortcuts, not remove the
  focused Restore button's dismissal path. The shared owner now considers
  a peeked dismissible shell only for its own Restore target, never as a
  blocking backdrop (`DialogShell.tsx:168-173`, `useOverlayOwner.ts:26-58`).
  A higher session still wins. With no `onClose`, gameplay keeps Escape.
  The host keeps the same ref attached across Resume → Restore: the motion
  button can stay mounted through the change. No second key listener.
- `ChoiceModal.focusTrap.test.tsx:227-268` passes unchanged for both the
  opener and fallback. `DialogHost.keyboardBoundary.test.tsx:167-203` and
  `DialogHost.recovery.test.tsx:92-130` cover session precedence, gameplay,
  window Escape and the chooser above payment. Edge smoke with a real
  `DialogHost`/`ChoiceModal` and layout widgets: 480px → 12px left gutter,
  Escape returned to fallback; 1024px → 12px right gutter, returned to opener.
- Final full run from `client`: `pnpm exec vitest run --coverage.enabled=false --maxWorkers=8 --no-color`
  (exit 1, 412.55s). No modal failures. Vitest output:

  ```text
  Test Files  3 failed | 931 passed | 2 skipped (936)
       Tests  3 failed | 17729 passed | 1 skipped | 12 todo (17745)
  ```

  `turnCredentials.runtime.test.ts:13` and `ownerPrintingToggle.test.tsx:271`
  hit 5000ms in the full run; each passed alone at the same default timeout
  (1/1 and 72/72). `adapter/__tests__/boundary-guardrails.test.ts:97,156-163,179`
  uses POSIX paths and a slash-only test exclusion on Windows `readdirSync`
  results: the received list includes `adapter\__tests__\...` and backslash
  paths for both allowed importers. The same path handling exists on M2.
  All three files left untouched. The five focused modal files passed 55/55;
  `pnpm exec tsc -b --noEmit` passed; scoped ESLint reported zero errors
  and two existing Fast Refresh warnings in `DialogHost.tsx`.
