import type { ObjectId } from "../adapter/types.ts";
import type { CardPose } from "../components/animation/cardVfx/cardAnchors.ts";
import { usePreferencesStore } from "../stores/preferencesStore.ts";

const ENTRY = "[data-stack-entry]";

export const PENDING_CAST_HOLD_STYLE = { left: "clamp(16px, 5vw, 96px)", top: "38vh", width: 80, height: 112 } as const;

/** Same viewport pose as the hold at the side of the casting prompt. */
export function pendingCastHoldPose(): CardPose {
  const { width: w, height: h } = PENDING_CAST_HOLD_STYLE;
  const left = Math.min(96, Math.max(16, window.innerWidth * 0.05));
  return { x: left + w / 2, y: window.innerHeight * 0.38 + h / 2, w, h, angleDeg: 0 };
}

function pose(rect: DOMRect, w = rect.width, h = rect.height): CardPose {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, w, h, angleDeg: 0 };
}

/** A clipped or collapsed stack's control is a better anchor than its offscreen entries:
 *  an entry is an anchor only while the stack shows all of it. */
export function stackCardPose(): CardPose;
export function stackCardPose(id: ObjectId): CardPose | null;
export function stackCardPose(id?: ObjectId): CardPose | null {
  const tab = document.querySelector('[data-testid="stack-collapsed-tab"]')?.getBoundingClientRect();
  if (tab && tab.width > 0) return pose(tab, 80, 112);
  const clip = document.querySelector("[data-stack-pile-scroller]")?.getBoundingClientRect();
  const panel = document.querySelector('[data-testid="stack-panel"]')?.getBoundingClientRect();
  const panelPose = panel && panel.width > 0 ? pose(panel, 80, 112) : null;
  const entries = document.querySelectorAll<HTMLElement>(ENTRY);
  if (id !== undefined) {
    for (const entry of entries) {
      if (entry.dataset.stackEntry !== String(id) && !entry.dataset.groupedIds?.split(" ").includes(String(id))) continue;
      const rect = entry.getBoundingClientRect();
      const whole = rect.width > 0 && rect.height > 0
        && rect.left >= Math.max(0, clip?.left ?? 0) && rect.right <= Math.min(window.innerWidth, clip?.right ?? Infinity)
        && rect.top >= Math.max(0, clip?.top ?? 0) && rect.bottom <= Math.min(window.innerHeight, clip?.bottom ?? Infinity);
      return whole ? pose(rect) : panelPose;
    }
    return null;
  }
  let top: DOMRect | undefined;
  let previous: DOMRect | undefined;
  for (const entry of entries) {
    if (entry.hasAttribute("data-stack-departing")) continue;
    const rect = entry.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.right <= 0 || rect.left >= window.innerWidth || rect.bottom <= 0 || rect.top >= window.innerHeight
      || (clip && (rect.bottom <= clip.top || rect.top >= clip.bottom || rect.right <= clip.left || rect.left >= clip.right))) continue;
    previous = top;
    top = rect;
  }
  if (top) {
    const result = pose(top);
    if (previous) {
      result.x += top.left - previous.left;
      result.y = Math.min(clip?.bottom ?? window.innerHeight, result.y + top.top - previous.top);
    }
    return result;
  }
  return panelPose ?? { x: window.innerWidth * (usePreferencesStore.getState().stackDockSide === "left" ? 0.25 : 0.75),
    y: window.innerHeight * 0.4, w: 80, h: 112, angleDeg: 0 };
}
