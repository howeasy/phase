import { useLayoutEffect, useRef, type RefObject } from "react";
import { useUiStore } from "../stores/uiStore.ts";

// Root stacking contexts, not widget order. Nested scopes and portal branches
// are resolved by the winning root's FocusScope manager.
const bands = {
  prompt: 40, viewer: 41, chooser: 42, popover: 50, overflow: 58, zone: 60,
  hand: 91, menu: 110, fan: 120, map: 130, session: 140,
};
export type OverlayLayer = keyof typeof bands;
interface Owner {
  layer: OverlayLayer;
  root: HTMLElement;
  escape: () => void;
}
const owners: Owner[] = [];
let top: Owner | undefined;

function updateStack() {
  top = undefined;
  for (const owner of owners) {
    if (!top || bands[owner.layer] > bands[top.layer] ||
      (owner.layer === top.layer && top.root.compareDocumentPosition(owner.root) & Node.DOCUMENT_POSITION_FOLLOWING)) {
      top = owner;
    }
  }
  for (const owner of owners) owner.root.toggleAttribute("inert", owner !== top);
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
  if (ui.flexEditMode && top.layer !== "session") ui.setFlexEditMode(false);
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
