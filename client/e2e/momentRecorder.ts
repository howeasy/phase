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
  emblem: EmblemSample | null;
  word: WordSample | null;
  glow: Drawn | null;
  /** The row's home badge, when one is laid out (even while the cue still hides it). */
  badge: Drawn | null;
  /** Home badges drawn visibly on screen this frame. */
  badges: number;
  /** Every designation badge drawn visibly on screen this frame. */
  designations: number;
}

export interface RecordSpec {
  /** The data-moment-cue / data-moment-glow value. */
  moment: string;
  /** The slot whose home badge is followed; "table" watches the whole page. */
  slot: number | "table";
  /** The home badge's data-designation, or null when the row has no badge. */
  designation: string | null;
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
    const boxOf = (node: Element): Box => {
      const box = node.getBoundingClientRect();
      return { left: box.left, top: box.top, width: box.width, height: box.height };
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
      const emblemNode = cue?.querySelector<HTMLElement>("[data-moment-emblem]") ?? null;
      const wordNode = cue?.querySelector<HTMLElement>("[data-moment-word]") ?? null;
      const glowNode = document.querySelector<HTMLElement>(`[data-moment-glow="${spec.moment}"]`);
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
      let glow: Drawn | null = null;
      if (glowNode) {
        const box = boxOf(glowNode);
        const laid = laidOut(glowNode);
        glow = { box, opacity: laid ? opacityOf(glowNode) : 0, onScreen: laid && onScreen(box) };
      }
      const drawnBadges = drawn(badgeNodes());
      const badgeNode = drawnBadges[0] ?? badgeNodes().find(laidOut) ?? null;
      let badge: Drawn | null = null;
      if (badgeNode) {
        const box = boxOf(badgeNode);
        badge = { box, opacity: opacityOf(badgeNode), onScreen: laidOut(badgeNode) && onScreen(box) };
      }
      return {
        time: performance.now(),
        cue: cue !== null,
        emblem,
        word,
        glow,
        badge,
        badges: drawnBadges.length,
        designations: drawn(Array.from(document.querySelectorAll<HTMLElement>("[data-designation]"))).length,
      };
    };
    const recorder: MomentRecorder = { frames, stop: () => { running = false; } };
    window.__momentFrames = recorder;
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
