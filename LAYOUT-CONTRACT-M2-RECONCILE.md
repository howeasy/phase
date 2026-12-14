# Layout contract M2 reconciliation

Branch `feat/layout-contract-m2`, based on Slice 1 `4b3a356d27`.

## Reconciliation checklist

- [ ] `client/src/pages/GamePage.tsx:2020–2031` still bounds the rail when `plan.railScroll` engages the reversed scrollport. This is not the removed battlefield clamp. Preserve the existing docked path; floating drops must not inherit the scrollport's bounds.
- [ ] `client/src/hooks/useGameLayout.ts:25–40` measures the rail and piles by querying and observing descendants of the game column. A portaled node is no longer a descendant; do not feed its new dimensions back into allocation while detached, and bind measurement to the new docked node after re-dock.
- [ ] `client/src/pages/GamePage.tsx:1740,1910–1926` puts the hand row inside the paint-containing frame. A sibling root above that frame would paint above every hand card, regardless of the card's local z-index (`client/src/components/hand/PlayerHand.tsx:695–703`). The host needs a layer below lifted/carried cards.
- [ ] `client/src/hooks/useGameLayout.ts:46–53` memoizes by intrinsic demand and layout settings. A floating position must not enter those dependencies, including indirectly through an entire `WidgetOverride` object.

## Round 2 follow-ups

- The existing column clip remains in the floating layout, but paint containment and the grid stacking context are disabled in that layout only. The hand row and floating host then share the game root's stacking context (hand 37, host 36). Reconcile if Slice 1 moves its fixed overlays back inside the column or relies on it as a fixed containing block.
