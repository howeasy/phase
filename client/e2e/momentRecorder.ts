/// <reference lib="dom" />
// Records what the page draws around a moment cue, frame by frame, so a test can prove where the big emblem rests,
// how it lands (glide, fade, or a glow on the badge), and that the badge is drawn once after the cue.
import type { Page } from "@playwright/test";

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Drawn {
  box: Box;
  opacity: number;
  onScreen: boolean;
}

export type EmblemPicture =
  | { kind: "image"; src: string; complete: boolean; naturalWidth: number }
  | { kind: "glyph"; glyph: string };

export interface EmblemSample extends Drawn {
  picture: EmblemPicture;
}

export interface WordSample extends Drawn {
  text: string;
}

export interface FoldGate {
  /** When the gate measured the real landing layout. A deferred local phase-bar slot is
   *  measured at its first fold paint; every other host at the label frame. */
  measuredAt: "label" | "fold";
  /** Why momentFoldTarget rejects the fold at this snapshot. */
  reason: string;
  seat: { selector: string; box: Box } | null;
  /** The travel-time rest spot the label layout effect passed to momentFoldTarget. */
  rest: { x: number; y: number; size: number } | null;
  /** The home badge (or folded +N chip) momentBadge selects, when one is visible. */
  badge: { source: "badge" | "chip"; box: Box; opacity: number; pending: boolean; landing: string | null } | null;
  /** Every designation badge inside the seat's HUD, with why it fails the anchor test. */
  candidates: { box: Box; opacity: number; pending: boolean; visible: boolean; why: string | null }[];
  /** Every bar-more-badges chip inside the seat's HUD. */
  chips: { box: Box | null; opacity: number; pending: boolean; landing: string | null; visible: boolean }[];
  /** Pending badge and chip state on the last frame before the label mounted. */
  beforeLabel: { phase: string | null; badgePending: boolean; chipLanding: string | null } | null;
  /** Controls blocking the straight route from the badge to the rest spot. */
  blockers: { surface: string; box: Box }[];
  /** Whether prefers-reduced-motion is reduce at the label frame. */
  reduced: boolean;
}

export interface FrameSample {
  time: number;
  cue: boolean;
  phase: string | null;
  /** The label's entrance animations have finished. */
  settled: boolean;
  /** A matching cue can mount for placement and never get far enough to draw. */
  placementPhase: string | null;
  emblem: EmblemSample | null;
  word: WordSample | null;
  glow: Drawn | null;
  flight: Drawn | null;
  /** Root stacking levels whenever a resolving permanent and cue surface are both painted. */
  arrivalLayers: { cue: number; card: number; surface: "emblem" | "word" | "transfer"; overlaps: boolean }[];
  /** The rendered seat plate on the other side of the cue's resting gap. */
  plate: Box | null;
  /** The local slim phase bar's frame; null on hosts without a phase bar. */
  phaseBar: Box | null;
  /** The phase bar's fit arrangement: density, compaction and badge cap. */
  phaseBarState: string | null;
  /** The current band-centring shift written for the local phase bar's slot. */
  bandShift: number | null;
  /** The local bar slot's computed translate, which follows that shift through its transition. */
  slotTranslate: number | null;
  /** The home badge is deliberately out of the local phase bar until its first fold. */
  barDeferred: boolean;
  opponentTabs?: { seat: number; box: Box }[];
  /** The browser found a target underneath the emblem, outside the cue subtree. */
  hitsUnderEmblem: boolean;
  /** Grid surfaces during a phone hold or at the first fully visible desktop frame. */
  pocketSurfaces?: { surface: string; box: Box }[];
  /** The row's home badge, when one is laid out. */
  badge: Drawn | null;
  badgeSeatOpacity: number;
  /** Home badges drawn visibly on screen this frame. */
  badges: number;
  unrelatedDesignations: number;
  /** Gate inputs sampled at the first safe layout snapshot, including a stationary fold's blocker. */
  foldGate?: FoldGate;
}

export interface RecordSpec {
  /** The data-moment-cue / data-moment-glow value. */
  moment: string;
  word: string;
  /** The seat whose home badge is followed. */
  slot: number;
  designation: string;
  phone: boolean;
}

interface MomentRecorder {
  frames: FrameSample[];
  stop: () => void;
}

declare global {
  interface Window {
    __momentFrames?: MomentRecorder;
  }
}

/** Starts sampling the page every animation frame until stopRecording. */
export async function startRecording(page: Page, spec: RecordSpec): Promise<void> {
  await page.evaluate((spec) => {
    const frames: FrameSample[] = [];
    let running = true;
    let sampledPocket = false;
    let sampledFoldGate = false;
    let sawDeferredLabel = false;
    let lastPrelabel: FoldGate["beforeLabel"] = null;
    const boxOf = (node: Element): Box => {
      const box = node.getBoundingClientRect();
      return { left: box.left, top: box.top, width: box.width, height: box.height };
    };
    const clippedBoxOf = (node: Element): Box => {
      let { left, top, right, bottom } = node.getBoundingClientRect();
      for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (style.display === "contents" || (style.overflowX === "visible" && style.overflowY === "visible")) continue;
        const frame = parent.getBoundingClientRect();
        const sx = parent.offsetWidth ? frame.width / parent.offsetWidth : 1;
        const sy = parent.offsetHeight ? frame.height / parent.offsetHeight : 1;
        const clipLeft = frame.left + parent.clientLeft * sx;
        const clipTop = frame.top + parent.clientTop * sy;
        if (style.overflowX !== "visible") {
          left = Math.max(left, clipLeft);
          right = Math.min(right, clipLeft + parent.clientWidth * sx);
        }
        if (style.overflowY !== "visible") {
          top = Math.max(top, clipTop);
          bottom = Math.min(bottom, clipTop + parent.clientHeight * sy);
        }
      }
      return { left, top, width: right - left, height: bottom - top };
    };
    const laidOut = (node: Element): boolean => {
      for (let current: Element | null = node; current && current !== document.documentElement; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
      }
      return true;
    };
    const opacityOf = (node: Element): number => {
      let value = 1;
      for (let current: Element | null = node; current && current !== document.documentElement; current = current.parentElement) {
        value *= Number(getComputedStyle(current).opacity);
      }
      return value;
    };
    const onScreen = (box: Box) => box.width > 0 && box.height > 0
      && box.left >= -0.5 && box.top >= -0.5
      && box.left + box.width <= window.innerWidth + 0.5 && box.top + box.height <= window.innerHeight + 0.5;
    const intersectsViewport = (box: Box) => box.width > 0 && box.height > 0
      && box.left < innerWidth && box.left + box.width > 0 && box.top < innerHeight && box.top + box.height > 0;
    const overlaps = (a: Box, b: Box) => a.left < b.left + b.width && a.left + a.width > b.left
      && a.top < b.top + b.height && a.top + a.height > b.top;
    const rootLayer = (node: Element): number => {
      // The card portal and board are separate root contexts. #root is just a wrapper;
      // the paint-contained board column, not the cue's local z-index, competes with the portal.
      let level = 0;
      for (let current: Element | null = node; current && current !== document.body; current = current.parentElement) {
        const { position, zIndex, contain } = getComputedStyle(current);
        if (position === "fixed" || position === "sticky" || (position !== "static" && zIndex !== "auto")
          || /\b(paint|layout|strict|content)\b/.test(contain)) {
          level = zIndex === "auto" ? 0 : Number(zIndex);
        }
      }
      return level;
    };
    const sampleDrawn = (node: HTMLElement): Drawn => {
      const box = boxOf(node);
      const laid = laidOut(node);
      return { box, opacity: laid ? opacityOf(node) : 0, onScreen: laid && onScreen(box) };
    };
    const drawn = (nodes: HTMLElement[]) => nodes.filter((node) => {
      if (!laidOut(node) || opacityOf(node) <= 0.5) return false;
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.height > 0
        && box.left >= -0.5 && box.top >= -0.5
        && box.left + box.width <= window.innerWidth + 0.5 && box.top + box.height <= window.innerHeight + 0.5;
    });
    const badgeNodes = (): HTMLElement[] => {
      const selector = `[data-designation="${spec.designation}"]`;
      return Array.from(document.querySelectorAll<HTMLElement>(`[data-player-hud="${spec.slot}"]`))
        .flatMap((hud) => Array.from(hud.querySelectorAll<HTMLElement>(selector)));
    };
    const surfaceBoxOf = (node: Element, anchor: boolean): Box | null => {
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      const pending = anchor && node.hasAttribute("data-moment-pending");
      if (style.visibility === "hidden" || style.visibility === "collapse"
        || (Number(style.opacity) === 0 && !pending)) return null;
      let left = Math.max(0, rect.left);
      let right = Math.min(window.innerWidth, rect.right);
      let top = Math.max(0, rect.top);
      let bottom = Math.min(window.innerHeight, rect.bottom);
      if (right <= left || bottom <= top) return null;
      for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const parentStyle = getComputedStyle(parent);
        if (parentStyle.display === "none" || Number(parentStyle.opacity) === 0) return null;
        const clipX = parentStyle.overflowX !== "visible";
        const clipY = parentStyle.overflowY !== "visible";
        if (parentStyle.display === "contents" || (!clipX && !clipY)) continue;
        const frame = parent.getBoundingClientRect();
        const sx = parent.offsetWidth ? frame.width / parent.offsetWidth : 1;
        const sy = parent.offsetHeight ? frame.height / parent.offsetHeight : 1;
        const clipLeft = frame.left + parent.clientLeft * sx;
        const clipTop = frame.top + parent.clientTop * sy;
        if (clipX) {
          left = Math.max(left, clipLeft);
          right = Math.min(right, clipLeft + parent.clientWidth * sx);
        }
        if (clipY) {
          top = Math.max(top, clipTop);
          bottom = Math.min(bottom, clipTop + parent.clientHeight * sy);
        }
        if (right <= left || bottom <= top) return null;
      }
      if (anchor && (rect.width - (right - left) > 0.5 || rect.height - (bottom - top) > 0.5)) return null;
      return { left, top, width: right - left, height: bottom - top };
    };
    const entersEdge = (start: number, end: number, edge: number): number => {
      if (start > edge) return 0;
      return end > edge ? (edge - start) / (end - start) : Infinity;
    };
    const blocksRoute = (
      from: { x: number; y: number; size: number }, to: { x: number; y: number; size: number }, box: Box, gap: number,
    ): boolean => {
      const a = from.size / 2;
      const b = to.size / 2;
      const right = box.left + box.width;
      const bottom = box.top + box.height;
      const entry = Math.max(
        entersEdge(from.x + a, to.x + b, box.left - gap),
        entersEdge(a - from.x, b - to.x, -right - gap),
        entersEdge(from.y + a, to.y + b, box.top - gap),
        entersEdge(a - from.y, b - to.y, -bottom - gap),
      );
      if (entry >= 1) return false;
      const reverse = Math.max(
        entersEdge(to.x + b, from.x + a, box.left - gap),
        entersEdge(b - to.x, a - from.x, -right - gap),
        entersEdge(to.y + b, from.y + a, box.top - gap),
        entersEdge(b - to.y, a - from.y, -bottom - gap),
      );
      return entry < 1 - reverse;
    };
    const sampleFoldGate = (
      cue: HTMLElement, emblemNode: HTMLElement | null, beforeLabel: FoldGate["beforeLabel"],
    ): FoldGate => {
      const phone = spec.phone;
      const measuredAt = cue.dataset.momentPhase === "fold" ? "fold" : "label";
      const hud = `[data-player-hud="${spec.slot}"]`;
      const badgeSelector = `[data-designation="${spec.designation}"]`;
      const control = "button, a[href], [role='button'], [role='slider'], input, select";
      const boardControls = `${control}, [data-flex-splitter], [data-hand-raise-target], [data-moment-obstacle], [data-life-total], [data-testid^='horde-clock-']`;
      const desktopControls = `${boardControls}, [data-hud-name-row] > span[title], [data-opponent-tab-name], .two-mains-who, [data-two-mains], [data-player-bar-slot]`;
      const life = "[data-life-total], [data-testid^='horde-clock-']";
      const name = "[data-hud-name-row] > span[title], [data-opponent-tab-name], .two-mains-who";
      const docked = "[data-two-mains], [data-player-bar-slot]";
      let seat: FoldGate["seat"] = null;
      let seatElement: HTMLElement | null = null;
      for (const selector of [`div${hud}`, `button${hud}`, hud]) {
        for (const node of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
          const box = surfaceBoxOf(node, false);
          if (box) {
            seat = { selector, box };
            seatElement = node;
            break;
          }
        }
        if (seat) break;
      }
      const huds = Array.from(document.querySelectorAll<HTMLElement>(hud));
      const badgeEntries = huds.flatMap((node) => Array.from(node.querySelectorAll<HTMLElement>(badgeSelector))
        .map((badge) => ({ node, badge })));
      const candidates = badgeEntries.map(({ badge }) => {
        const rect = badge.getBoundingClientRect();
        const box = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
        const anchor = surfaceBoxOf(badge, true);
        const laid = laidOut(badge);
        const opacity = laid ? opacityOf(badge) : 0;
        const pending = badge.hasAttribute("data-moment-pending");
        const visibility = getComputedStyle(badge).visibility;
        let why: string | null = null;
        if (!laid) why = "not laid out";
        else if (rect.width <= 0 || rect.height <= 0) why = "zero size";
        else if (visibility === "hidden" || visibility === "collapse") why = `visibility ${visibility}`;
        else if (opacity === 0 && !pending) why = "effective opacity 0 without data-moment-pending";
        else if (!anchor) why = "clipped or outside the viewport";
        return { box, opacity, pending, visible: anchor !== null, why };
      });
      const chips = huds.flatMap((node) => Array.from(node.querySelectorAll<HTMLElement>('[data-testid="bar-more-badges"]')))
        .map((node) => {
          const rect = node.getBoundingClientRect();
          const laid = laidOut(node);
          return {
            box: rect.width > 0 && rect.height > 0 ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null,
            opacity: laid ? opacityOf(node) : 0,
            pending: node.hasAttribute("data-moment-pending"),
            landing: node.getAttribute("data-moment-landing"),
            visible: surfaceBoxOf(node, true) !== null,
          };
        });
      let foldedChip: HTMLElement | null = null;
      for (const row of Array.from(document.querySelectorAll<HTMLElement>(`${hud} [data-plate-badges][data-badge-cap]`))) {
        const parent = row.parentElement;
        if (!parent) continue;
        const children = Array.from(row.children).filter((child) => !child.hasAttribute("data-moment-bar-deferred"));
        for (let i = Number(row.dataset.badgeCap); i < children.length; i++) {
          const child = children[i];
          if (!child || (!child.matches(badgeSelector) && !child.querySelector(badgeSelector))) continue;
          foldedChip = Array.from(parent.querySelectorAll<HTMLElement>('[data-testid="bar-more-badges"]'))
            .find((node) => surfaceBoxOf(node, true) !== null) ?? null;
          break;
        }
        if (foldedChip) break;
      }
      let badge: FoldGate["badge"] = null;
      if (seat) {
        let visibleBadge = seatElement
          ? badgeEntries.findIndex(({ node }, index) => candidates[index]?.visible === true && seatElement?.contains(node))
          : -1;
        if (visibleBadge < 0) visibleBadge = candidates.findIndex((candidate) => candidate.visible);
        if (visibleBadge >= 0) {
          const candidate = candidates[visibleBadge]!;
          badge = {
            source: "badge", box: candidate.box, opacity: candidate.opacity,
            pending: candidate.pending, landing: null,
          };
        } else if (foldedChip) {
          const box = surfaceBoxOf(foldedChip, true);
          if (box) {
            badge = {
              source: "chip", box,
              opacity: laidOut(foldedChip) ? opacityOf(foldedChip) : 0,
              pending: foldedChip.hasAttribute("data-moment-pending"),
              landing: foldedChip.getAttribute("data-moment-landing"),
            };
          }
        }
      }
      const left = Number.parseFloat(cue.style.left || getComputedStyle(cue).left);
      const top = Number.parseFloat(cue.style.top || getComputedStyle(cue).top);
      const origin = (cue.style.transformOrigin || getComputedStyle(cue).transformOrigin).split(/\s+/);
      const originX = Number.parseFloat(origin[0] ?? "");
      const originY = Number.parseFloat(origin[1] ?? "");
      const size = Number.parseFloat(emblemNode?.style.width || (emblemNode ? getComputedStyle(emblemNode).width : ""));
      const rest = [left, top, originX, originY, size].every((value) => Number.isFinite(value))
        ? { x: left + originX, y: top + originY, size } : null;
      const controls: FoldGate["blockers"] = [];
      const grid = document.querySelector("[data-board-grid]");
      if (grid) {
        for (const node of Array.from(grid.querySelectorAll<HTMLElement>(phone ? boardControls : desktopControls))) {
          const box = surfaceBoxOf(node, false);
          if (!box) continue;
          if (node.matches("[data-battlefield-row] button[data-permanent-count], [data-battlefield-row] [data-permanent-card] button")) continue;
          if (!node.matches(`${control}, [data-moment-obstacle]`)) {
            if (node.matches('[data-hand-raise-target][aria-hidden="true"], [data-player-bar-slot]')) continue;
            if (node.matches(`${name}, ${life}`) && node.closest(hud)) continue;
            if (node.matches(docked) && (node.closest(hud) || node.querySelector(hud))) continue;
          }
          const surface = node.getAttribute("aria-label") || node.title || node.dataset.testid
            || node.querySelector("img[alt]")?.getAttribute("alt") || node.textContent?.trim()
            || `${node.tagName} ${node.dataset.objectId ?? ""}`.trim();
          controls.push({ surface, box });
        }
      }
      const spot = badge ? {
        x: badge.box.left + badge.box.width / 2,
        y: badge.box.top + badge.box.height / 2,
        size: Math.max(badge.box.height, 20),
      } : null;
      const gap = phone ? 0 : 1;
      const blockers = spot && rest ? controls.filter(({ box }) => blocksRoute(spot, rest, box, gap)) : [];
      let reason: string;
      if (!seat) reason = `no visible seat anchor ${hud}`;
      else if (!badge) {
        const chip = chips.find((candidate) => candidate.visible);
        reason = candidates.length === 0
          ? `no ${badgeSelector} badge in ${hud}${chip ? `; visible +N chip landing=${chip.landing ?? "none"}` : ""}`
          : `no visible badge: ${candidates.map((candidate) => candidate.why ?? "visible").join("; ")}`;
      } else if (!rest) reason = "label layout has no measured rest spot";
      else if (badge.source === "chip") {
        const landing = beforeLabel?.chipLanding ?? badge.landing;
        reason = landing !== spec.moment
          ? `+N chip does not reserve ${spec.moment}: data-moment-landing=${landing ?? "missing"}`
          : blockers.length > 0
            ? `route blocked by ${blockers.map(({ surface }) => JSON.stringify(surface)).join(", ")}`
            : `route clear at ${measuredAt} snapshot`;
      } else if (blockers.length > 0) {
        reason = `route blocked by ${blockers.map(({ surface }) => JSON.stringify(surface)).join(", ")}`;
      } else {
        reason = `badge visible and route clear at ${measuredAt} snapshot`;
      }
      return {
        measuredAt, reason, seat, rest, badge, candidates, chips, beforeLabel, blockers,
        reduced: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      };
    };
    const sample = (): FrameSample => {
      const cue = document.querySelector<HTMLElement>(`[data-moment-cue="${spec.moment}"]`);
      const measuringWord = cue ? null : Array.from(document.querySelectorAll("[data-moment-phase] > [data-moment-word]"))
        .find((node) => node.textContent?.trim() === spec.word);
      const placementPhase = measuringWord?.parentElement?.dataset.momentPhase ?? null;
      const opponent = spec.phone && spec.slot !== 0;
      const emblemNode = cue?.querySelector<HTMLElement>("[data-moment-emblem]") ?? null;
      const wordNode = cue?.querySelector<HTMLElement>("[data-moment-word]") ?? null;
      const glowNode = document.querySelector<HTMLElement>(`[data-moment-glow="${spec.moment}"]`);
      const flightNode = document.querySelector<HTMLElement>(`[data-moment-flight="${spec.moment}"]`);
      const flight = flightNode ? sampleDrawn(flightNode) : null;
      let emblem: EmblemSample | null = null;
      if (emblemNode) {
        const box = boxOf(emblemNode);
        const laid = laidOut(emblemNode);
        const img = emblemNode.querySelector("img");
        emblem = {
          box, opacity: laid ? opacityOf(emblemNode) : 0, onScreen: laid && onScreen(box),
          picture: img
            ? { kind: "image", src: img.getAttribute("src") ?? "", complete: img.complete, naturalWidth: img.naturalWidth }
            : { kind: "glyph", glyph: (emblemNode.textContent ?? "").trim() },
        };
      }
      let word: WordSample | null = null;
      if (wordNode) {
        const box = boxOf(wordNode);
        const laid = laidOut(wordNode);
        word = { box, opacity: laid ? opacityOf(wordNode) : 0, onScreen: laid && onScreen(box), text: (wordNode.textContent ?? "").trim() };
      }
      const homeNodes = badgeNodes();
      const drawnBadges = drawn(homeNodes);
      const badgeNode = drawnBadges[0] ?? homeNodes.find((node) => laidOut(node) && intersectsViewport(boxOf(node))) ?? null;
      const barDeferred = Array.from(document.querySelectorAll<HTMLElement>(
        `[data-player-hud="${spec.slot}"] [data-moment-badge-slot][data-moment-bar-deferred]`,
      )).some((slot) => slot.querySelector(`[data-designation="${spec.designation}"]`) !== null);
      if (!cue && placementPhase !== null && placementPhase !== "label") {
        const pending = Array.from(document.querySelectorAll<HTMLElement>(`[data-player-hud="${spec.slot}"] [data-moment-pending]`));
        const chip = document.querySelector<HTMLElement>(`[data-player-hud="${spec.slot}"] [data-testid="bar-more-badges"]`);
        lastPrelabel = {
          phase: placementPhase,
          badgePending: pending.some((node) => node.matches(`[data-designation="${spec.designation}"]`)),
          chipLanding: chip?.getAttribute("data-moment-landing") ?? null,
        };
      }
      const badgeSeat = badgeNode?.closest("[data-play-surface]");
      const plateNodes = Array.from(document.querySelectorAll<HTMLElement>(`[data-player-hud="${spec.slot}"]`));
      const plates = plateNodes.filter((node) => laidOut(node) && opacityOf(node) > 0 && intersectsViewport(boxOf(node)));
      const tab = spec.phone ? plates.find((node) => node.matches("[data-opponent-strip] button")) : undefined;
      const seat = tab ?? plates.find((node) => node.tagName === "DIV") ?? plates[0];
      const plate = spec.phone ? seat?.querySelector("[data-hud-plate]") ?? seat : seat;
      const phase = cue?.dataset.momentPhase ?? null;
      const phaseBar = document.querySelector<HTMLElement>(`[data-player-hud="${spec.slot}"] [data-two-mains]`);
      const barLayout = phaseBar?.querySelector<HTMLElement>("[data-player-bar-layout]");
      const barBadges = phaseBar?.querySelector<HTMLElement>("[data-plate-badges]");
      const phaseBarState = phaseBar ? JSON.stringify({
        density: phaseBar.dataset.density ?? null,
        bare: barLayout?.hasAttribute("data-bare") ?? false,
        tiny: barLayout?.hasAttribute("data-tiny") ?? false,
        gathered: Boolean(barLayout?.querySelector("[data-gathered]")),
        badgeCap: barBadges?.getAttribute("data-badge-cap") ?? null,
      }) : null;
      const barSlot = phaseBar?.closest<HTMLElement>("[data-player-bar-slot]") ?? null;
      const shiftRaw = barSlot ? getComputedStyle(barSlot).getPropertyValue("--band-centre-shift").trim() : "";
      const bandShift = barSlot ? (shiftRaw ? Number.parseFloat(shiftRaw) || 0 : 0) : null;
      const translateRaw = barSlot ? getComputedStyle(barSlot).translate.trim() : "";
      const slotTranslate = barSlot ? (translateRaw && translateRaw !== "none" ? Number.parseFloat(translateRaw) || 0 : 0) : null;
      const hit = spec.phone && emblem?.onScreen ? document.elementFromPoint(
        emblem.box.left + emblem.box.width / 2, emblem.box.top + emblem.box.height / 2,
      ) : null;
      let pocketSurfaces: FrameSample["pocketSurfaces"];
      const arrivalLayers: FrameSample["arrivalLayers"] = [];
      const visibleInk: { node: HTMLElement; box: Box; surface: FrameSample["arrivalLayers"][number]["surface"] }[] = [];
      if (emblemNode && emblem && intersectsViewport(emblem.box) && emblem.opacity > 0) {
        visibleInk.push({ node: emblemNode, box: emblem.box, surface: "emblem" });
      }
      if (wordNode && word && intersectsViewport(word.box) && word.opacity > 0) {
        visibleInk.push({ node: wordNode, box: word.box, surface: "word" });
      }
      if (flightNode && flight && intersectsViewport(flight.box) && flight.opacity > 0) {
        visibleInk.push({ node: flightNode, box: flight.box, surface: "transfer" });
      }
      if (visibleInk.length > 0) {
        for (const card of Array.from(document.querySelectorAll("[data-board-card-flight='resolve-permanent']:not([data-board-card-still])"))) {
          if (!laidOut(card) || opacityOf(card) <= 0) continue;
          const box = clippedBoxOf(card);
          if (!intersectsViewport(box)) continue;
          const cardLayer = rootLayer(card);
          for (const ink of visibleInk) {
            arrivalLayers.push({ cue: rootLayer(ink.node), card: cardLayer, surface: ink.surface, overlaps: overlaps(box, ink.box) });
          }
        }
      }
      const fullyDrawn = emblem?.onScreen && emblem.opacity >= 0.99 && word?.onScreen && word.opacity >= 0.9;
      if (plate && (spec.phone ? phase === "label" : !sampledPocket && fullyDrawn)) {
        sampledPocket = true;
        const controls = "button, [role='button'], [role='slider'], [data-hand-raise-target], [data-life-total], [data-testid^='horde-clock-']";
        const selector = spec.phone ? controls : `${controls}, [data-permanent-card], [data-hand-card], [data-opponent-hand-card]`;
        pocketSurfaces = Array.from(document.querySelectorAll<HTMLElement>(`[data-board-grid] :is(${selector})`)).flatMap((node) => {
          if (!laidOut(node) || opacityOf(node) === 0) return [];
          const box = clippedBoxOf(node);
          if (!intersectsViewport(box)) return [];
          const surface = node.getAttribute("aria-label") || node.title || node.dataset.testid
            || node.querySelector("img[alt]")?.getAttribute("alt") || node.textContent?.trim()
            || `${node.tagName} ${node.dataset.objectId ?? ""}`.trim();
          return [{ surface, box }];
        });
      }
      const opponentTabs = opponent && pocketSurfaces
        ? Array.from(document.querySelectorAll<HTMLElement>("[data-opponent-strip] button[data-player-hud]"))
          .filter((node) => laidOut(node) && opacityOf(node) > 0 && intersectsViewport(boxOf(node)))
          .map((node) => ({ seat: Number(node.dataset.playerHud), box: boxOf(node) }))
        : undefined;
      const designations = drawn(Array.from(document.querySelectorAll<HTMLElement>("[data-designation]")));
      const frame: FrameSample = {
        time: performance.now(),
        cue: cue !== null,
        phase,
        // The entrance fills forwards through the hold (endDelay), before `finished` starts the fold.
        settled: phase === "label" && [cue, wordNode].every((node) =>
          node?.getAnimations().every(({ effect }) => effect?.getComputedTiming().progress === 1)),
        placementPhase,
        emblem,
        word,
        glow: glowNode ? sampleDrawn(glowNode) : null,
        flight,
        arrivalLayers,
        // A wide plate can extend off the phone. Only the visible part anchors the cue.
        plate: plate ? (spec.phone ? clippedBoxOf(plate) : boxOf(plate)) : null,
        phaseBar: phaseBar ? boxOf(phaseBar) : null,
        phaseBarState,
        bandShift,
        slotTranslate,
        barDeferred,
        opponentTabs,
        hitsUnderEmblem: hit !== null && !cue?.contains(hit),
        pocketSurfaces,
        badge: badgeNode ? sampleDrawn(badgeNode) : null,
        badgeSeatOpacity: badgeSeat ? Number(getComputedStyle(badgeSeat).opacity) : 1,
        badges: drawnBadges.length,
        unrelatedDesignations: designations.filter((node) => node.dataset.designation !== spec.designation).length,
      };
      // A deferred slim bar cannot expose a route during its label: measure the
      // actual layout at the first fold paint, when the real badge is laid out.
      if (phase === "label" && barDeferred) sawDeferredLabel = true;
      const gateAt = phase === "label" && !barDeferred ? "label"
        : phase === "fold" && sawDeferredLabel && !barDeferred ? "fold" : null;
      if (!sampledFoldGate && cue && gateAt !== null) {
        sampledFoldGate = true;
        frame.foldGate = sampleFoldGate(cue, emblemNode, lastPrelabel);
      }
      return frame;
    };
    const recorder: MomentRecorder = { frames, stop: () => { running = false; } };
    window.__momentFrames = recorder;
    frames.push(sample());
    const tick = () => {
      if (!running) return;
      frames.push(sample());
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, spec);
}

/** Stops sampling and returns every recorded frame. */
export async function stopRecording(page: Page): Promise<FrameSample[]> {
  return page.evaluate(() => {
    const recorder = window.__momentFrames;
    if (!recorder) return [];
    recorder.stop();
    return recorder.frames;
  });
}

export interface DrawnBadge {
  designation: string | null;
  ariaLabel: string | null;
  text: string;
}

/** The badges `selector` matches that are laid out, fully on screen and visibly drawn (effective opacity above half). */
export async function drawnBadges(page: Page, selector: string): Promise<DrawnBadge[]> {
  return page.evaluate((selector) => {
    const shown: { designation: string | null; ariaLabel: string | null; text: string }[] = [];
    for (const node of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
      const box = node.getBoundingClientRect();
      if (!(box.width > 0 && box.height > 0)) continue;
      if (box.left < -0.5 || box.top < -0.5
        || box.left + box.width > window.innerWidth + 0.5 || box.top + box.height > window.innerHeight + 0.5) continue;
      let opacity = 1;
      let laid = true;
      for (let current: Element | null = node; current && current !== document.documentElement; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") { laid = false; break; }
        opacity *= Number(style.opacity);
      }
      if (!laid || opacity <= 0.5) continue;
      shown.push({
        designation: node.getAttribute("data-designation"),
        ariaLabel: node.getAttribute("aria-label"),
        text: (node.textContent ?? "").trim(),
      });
    }
    return shown;
  }, selector);
}
