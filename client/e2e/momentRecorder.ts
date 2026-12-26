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

export interface FrameSample {
  time: number;
  cue: boolean;
  phase: string | null;
  /** The label's entrance animations have finished. */
  settled: boolean;
  /** A matching cue can mount for placement and never get far enough to draw. */
  placementPhase: string | null;
  /** The phone opponent portal has a position, including while the incoming emblem is still in flight. */
  opponentPlaced: boolean;
  emblem: EmblemSample | null;
  word: WordSample | null;
  glow: Drawn | null;
  flight: Drawn | null;
  /** Root stacking levels whenever a resolving permanent and cue surface are both painted. */
  arrivalLayers: { cue: number; card: number; surface: "emblem" | "word" | "transfer"; overlaps: boolean }[];
  stackPanel: Box | null;
  /** The rendered seat plate on the other side of the cue's resting gap. */
  plate: Box | null;
  opponentTabs?: { seat: number; box: Box }[];
  /** The hand strip the table cue stands above. */
  handStrip: Box | null;
  /** The browser found a target underneath the emblem, outside the cue subtree. */
  hitsUnderEmblem: boolean;
  /** Painted surfaces around opponent placement, during a phone or desktop Ring hold, or at the first fully visible desktop frame. */
  pocketSurfaces?: { surface: string; box: Box; stackControl?: "button" | "next" | "collapsed" }[];
  /** The row's home badge, when one is laid out (even while the cue still hides it). */
  badge: Drawn | null;
  /** Home badges drawn visibly on screen this frame. */
  badges: number;
  /** Every designation badge drawn visibly on screen this frame. */
  designations: number;
  unrelatedDesignations: number;
}

export interface RecordSpec {
  /** The data-moment-cue / data-moment-glow value. */
  moment: string;
  word: string;
  /** The slot whose home badge is followed; "table" watches the whole page. */
  slot: number | "table";
  /** The home badge's data-designation, or null when the row has no badge. */
  designation: string | null;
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
    let sampledOpponentPlacement = false;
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
      while (node.parentElement && node.parentElement !== document.body) node = node.parentElement;
      return Number(getComputedStyle(node).zIndex);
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
      if (!spec.designation) return [];
      const selector = `[data-designation="${spec.designation}"]`;
      if (spec.slot === "table") return Array.from(document.querySelectorAll<HTMLElement>(selector));
      return Array.from(document.querySelectorAll<HTMLElement>(`[data-player-hud="${spec.slot}"]`))
        .flatMap((hud) => Array.from(hud.querySelectorAll<HTMLElement>(selector)));
    };
    const sample = (): FrameSample => {
      const cue = document.querySelector<HTMLElement>(`[data-moment-cue="${spec.moment}"]`);
      const measuringWord = cue ? null : Array.from(document.querySelectorAll("[data-moment-phase] > [data-moment-word]"))
        .find((node) => node.textContent?.trim() === spec.word);
      const placementPhase = measuringWord?.parentElement?.dataset.momentPhase ?? null;
      const opponent = spec.phone && spec.slot !== 0 && spec.slot !== "table";
      const label = cue ?? measuringWord?.parentElement;
      const opponentPlaced = opponent && Number.parseFloat(label?.style.width ?? "0") > 0;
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
      const plateNodes = spec.slot === "table" ? [] : Array.from(document.querySelectorAll<HTMLElement>(`[data-player-hud="${spec.slot}"]`));
      const plates = plateNodes.filter((node) => laidOut(node) && opacityOf(node) > 0 && intersectsViewport(boxOf(node)));
      const tab = spec.phone ? plates.find((node) => node.matches("[data-opponent-strip] button")) : undefined;
      const seat = tab ?? plates.find((node) => node.tagName === "DIV") ?? plates[0];
      const plate = spec.phone ? seat?.querySelector("[data-hud-plate]") ?? seat : seat;
      const handStrip = spec.slot === "table" ? document.querySelector("[data-player-hand]") : null;
      const phase = cue?.dataset.momentPhase ?? null;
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
      const sampleHold = spec.phone || spec.moment === "ringTemptsYou";
      const samplingPlacement = opponent && label && !sampledOpponentPlacement;
      if (plate && (samplingPlacement || (sampleHold ? phase === "label" : !sampledPocket && fullyDrawn))) {
        sampledPocket = true;
        sampledOpponentPlacement ||= opponentPlaced;
        let selector = spec.phone
          ? "[data-action-button-panel], [data-mobile-action-right] :is(button, [role='button']), "
            + "[data-testid='turn-status-line'], [data-testid='priority-mode-chips'], "
            + "[data-hand-chip], [data-hand-organizer], [data-hand-raise-target], [data-life-total], [data-testid^='horde-clock-']"
          : "[data-permanent-card], [data-hand-card], [data-drawer-card], [data-opponent-hand-card], [data-command-card], [data-zone-fan-card], [data-held-hand-card], [data-stack-entry], button, [data-testid='stack-panel']";
        if (spec.phone) {
          selector += ", [data-testid='stack-panel'] :is(button, [role='button'], [data-testid='stack-next-badge'])";
          if (spec.slot === 0 || spec.slot === "table") {
            selector += ", [data-testid='stack-panel'] :is([data-stack-count], [data-stack-pile-scroller])";
          }
        }
        pocketSurfaces = Array.from(document.querySelectorAll<HTMLElement>(selector)).flatMap((node) => {
          if (!laidOut(node) || opacityOf(node) === 0) return [];
          const box = clippedBoxOf(node);
          if (!intersectsViewport(box)) return [];
          const surface = node.getAttribute("aria-label") || node.title || node.dataset.testid
            || node.querySelector("img[alt]")?.getAttribute("alt") || node.textContent?.trim()
            || `${node.tagName} ${node.dataset.objectId ?? ""}`.trim();
          const stackControl = node.matches("[data-testid='stack-next-badge']") ? "next"
            : node.matches("[data-testid='stack-collapsed-tab']") ? "collapsed"
            : node.matches("[data-testid='stack-panel'] :is(button, [role='button'])") ? "button" : undefined;
          return [{ surface, box, stackControl }];
        });
      }
      const panel = pocketSurfaces && document.querySelector("[data-testid='stack-panel']");
      const stackPanel = panel && laidOut(panel) && opacityOf(panel) > 0 ? clippedBoxOf(panel) : null;
      const opponentTabs = opponent && pocketSurfaces
        ? Array.from(document.querySelectorAll<HTMLElement>("[data-opponent-strip] button[data-player-hud]"))
          .filter((node) => laidOut(node) && opacityOf(node) > 0 && intersectsViewport(boxOf(node)))
          .map((node) => ({ seat: Number(node.dataset.playerHud), box: boxOf(node) }))
        : undefined;
      const designations = drawn(Array.from(document.querySelectorAll<HTMLElement>("[data-designation]")));
      return {
        time: performance.now(),
        cue: cue !== null,
        phase,
        settled: phase === "label" && [cue, wordNode].every((node) =>
          node?.getAnimations().every(({ playState }) => playState === "finished")),
        placementPhase,
        opponentPlaced,
        emblem,
        word,
        glow: glowNode ? sampleDrawn(glowNode) : null,
        flight,
        arrivalLayers,
        stackPanel,
        plate: plate ? boxOf(plate) : null,
        opponentTabs,
        handStrip: handStrip ? boxOf(handStrip) : null,
        hitsUnderEmblem: hit !== null && !cue?.contains(hit),
        pocketSurfaces,
        badge: badgeNode ? sampleDrawn(badgeNode) : null,
        badges: drawnBadges.length,
        designations: designations.length,
        unrelatedDesignations: designations.filter((node) => node.dataset.designation !== spec.designation).length,
      };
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
