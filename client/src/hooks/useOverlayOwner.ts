import { useLayoutEffect, useRef, type RefObject } from "react";
import { useUiStore } from "../stores/uiStore.ts";

// Root stacking contexts, not widget order. Nested scopes and portal branches
// are resolved by the winning root's FocusScope manager.
const bands = {
  prompt: 40, viewer: 41, chooser: 42, modal: 50, popover: 50, roll: 55,
  overflow: 58, zone: 60, hand: 91, error: 100, menu: 110,
  fan: 120, help: 120, popup: 120, map: 130, diagnostics: 130, session: 140,
};
export type OverlayLayer = keyof typeof bands;
interface Owner {
  layer: OverlayLayer;
  root: HTMLElement;
  escape: () => void;
}
const owners: Owner[] = [];
let top: Owner | undefined;

function above(candidate: Owner, other: Owner) {
  const difference = bands[candidate.layer] - bands[other.layer];
  return difference !== 0 ? difference > 0
    : Boolean(other.root.compareDocumentPosition(candidate.root) & Node.DOCUMENT_POSITION_FOLLOWING);
}

function updateStack() {
  // A small popup can take Escape without providing a viewport backdrop.
  // Only a blocking surface can suspend the pointer shield underneath it.
  let blocker: Owner | undefined;
  top = undefined;
  for (const owner of owners) {
    if (!top || above(owner, top)) top = owner;
    if (owner.layer === "map" || owner.layer === "popover" || owner.layer === "menu" || owner.layer === "popup") continue;
    if (!blocker || above(owner, blocker)) blocker = owner;
  }
  for (const owner of owners) {
    owner.root.toggleAttribute("inert", !!blocker && above(blocker, owner));
  }
}

// Also called by the game shortcut listener: listener registration order must
// not decide whether Escape declines a request AND cancels the underlying cast.
export function handleOverlayEscape(event: KeyboardEvent): boolean {
  if (event.key !== "Escape") return false;
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) return true;
  if (!top) return false;
  event.preventDefault();
  event.stopImmediatePropagation();
  const ui = useUiStore.getState();
  const editingPanel = top.layer === "prompt" || top.layer === "viewer" || top.layer === "chooser"
    || top.layer === "zone" || top.layer === "overflow" || top.layer === "fan";
  if (ui.flexEditMode && editingPanel) ui.setFlexEditMode(false);
  else top.escape();
  return true;
}

/** Register only live, unpeeked roots. A non-dismissible modal still owns
 * Escape; it must not answer the decision behind it. */
export function useOverlayOwner(
  layer: OverlayLayer | undefined,
  root: RefObject<HTMLElement | null> | undefined,
  onEscape?: () => void,
) {
  const callback = useRef(onEscape);
  useLayoutEffect(() => { callback.current = onEscape; });
  useLayoutEffect(() => {
    if (!layer || !root?.current) return;
    const owner = { layer, root: root.current, escape: () => callback.current?.() };
    owners.push(owner);
    if (owners.length === 1) window.addEventListener("keydown", handleOverlayEscape);
    updateStack();
    return () => {
      owners.splice(owners.indexOf(owner), 1);
      owner.root.removeAttribute("inert");
      updateStack();
      if (!owners.length) window.removeEventListener("keydown", handleOverlayEscape);
    };
  }, [layer, root]);
}
