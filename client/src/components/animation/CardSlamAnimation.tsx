import { measureSurface } from "./cardVfx/cardAnchors.ts";
import { GAME_Z } from "../../constants/ui.ts";
import type { CombatStrikeBand } from "../../animation/combatStrike.ts";
import { FIXED_SLAM } from "../../animation/combatStrike.ts";
import { SWING_BOW_PX, swingPoseAt } from "../../animation/swingPath.ts";

/** Height of the card the swing was drawn on; its pixel distances scale from it. */
const DRAWN_CARD_HEIGHT_PX = 102;
/** Distance of the viewer from the table at that card height, for the pitch's depth. */
const PERSPECTIVE_PX = 600;
/** Spacing of the sampled pitch keyframes, in base milliseconds. */
const PITCH_SAMPLE_MS = 16;

/**
 * The whole swing's pitch as one animation added to the element's own
 * transform. `null` where element animations are unavailable.
 */
function pitchAnimation(
  element: HTMLElement,
  band: CombatStrikeBand,
  speedMultiplier: number,
  axisX: number,
  axisY: number,
  unit: number,
): Animation | null {
  if (typeof element.animate !== "function") return null;
  const totalMs = band.flightMs + band.returnMs;
  const samples = Math.ceil(totalMs / PITCH_SAMPLE_MS);
  const frames = Array.from({ length: samples + 1 }, (_, index) => {
    const { pitch } = swingPoseAt((totalMs * index) / samples, band);
    return {
      transform: `perspective(${PERSPECTIVE_PX * unit}px) rotate3d(${axisX}, ${axisY}, 0, ${pitch.toFixed(2)}deg)`,
    };
  });
  return element.animate(frames, { duration: totalMs * speedMultiplier, composite: "add" });
}

/**
 * Elements with a slam currently in flight. A collapsed identical-permanent
 * group renders one representative card for the whole swarm, so several
 * DamageDealt events in the same combat step resolve to the *same* DOM node.
 * Without this guard each would start its own rAF loop fighting over the
 * element's `translate`/`scale`. We animate it once; callers fall back to a
 * floating number for the rest (so every hit still shows a number).
 */
const activeSlams = new WeakSet<HTMLElement>();

/**
 * Arena-style card swing: animates the ACTUAL card DOM element from its
 * battlefield position along one continuous path to the target and back,
 * raising it as it goes.
 *
 * Uses the independent CSS `translate`/`scale`/`rotate`/`filter` properties so
 * the animation composes on top of Framer Motion's `transform` (rotate,
 * opacity, y) without conflict. `rotate` is the sideways lean. The pitch needs
 * perspective, which only `transform` has, so it is added on top of Framer's
 * with a composited animation. `filter` carries the lift's drop shadow; the
 * element's own inline filter is restored exactly when the swing ends.
 *
 * `start` is when the swing begins on the frame clock (`performance.now()`),
 * so an effect given the same start lands on the same frame.
 *
 * `strike` is the combat strike band carried by the effect (a powerful hit
 * raises further and creeps through a heavy wind-up); omitted, the swing is
 * the fixed `CARD_SLAM_FLIGHT_MS` flight and `CARD_SLAM_TOTAL_MS` total.
 *
 * Returns `true` if the swing started (and will fire `onImpact`), or `false`
 * if the element is already mid-slam — letting the caller show a floating
 * number instead of dropping the hit entirely.
 */
export function applyCardSlam(
  element: HTMLElement,
  targetX: number,
  targetY: number,
  speedMultiplier: number,
  onImpact: () => void,
  start: number,
  strike?: CombatStrikeBand,
): boolean {
  // Translate the pile itself, not a child whose coordinate system has
  // already been rotated by the pile's tap transform.
  element = element.closest<HTMLElement>("[data-group-visual]") ?? element;
  if (activeSlams.has(element)) return false;
  activeSlams.add(element);

  const band = strike ?? FIXED_SLAM;
  const rect = element.getBoundingClientRect();
  const dx = targetX - (rect.x + rect.width / 2);
  const dy = targetY - (rect.y + rect.height / 2);
  const distance = Math.hypot(dx, dy);
  const height = measureSurface(element, { left: 0, top: 0 } as DOMRectReadOnly).pose.h;
  const unit = height > 0 ? height / DRAWN_CARD_HEIGHT_PX : 1;
  // Unit direction toward the target; the bow goes across it.
  const ux = distance > 0 ? dx / distance : 0;
  const uy = distance > 0 ? dy / distance : 0;

  // Impact and total under pace. There is no separate recoil phase: the swing
  // is its flight followed by its return.
  const impactMs = band.flightMs * speedMultiplier;
  const totalMs = (band.flightMs + band.returnMs) * speedMultiplier;

  // Restore every property this animation writes, exactly as it found it.
  const original = {
    translate: element.style.translate,
    scale: element.style.scale,
    rotate: element.style.rotate,
    filter: element.style.filter,
    zIndex: element.style.zIndex,
  };
  // `none` cannot be composed with a drop shadow; treat it as no filter.
  const ownFilter = original.filter === "none" ? "" : original.filter;
  let impactFired = false;

  // Elevate above other cards during animation
  element.style.zIndex = "100";

  // The card pitches about the axis across its direction of travel, so the
  // leading edge dips.
  const pitching =
    distance > 0 ? pitchAnimation(element, band, speedMultiplier, -uy, ux, unit) : null;
  if (pitching) pitching.startTime = start;

  const restore = () => {
    pitching?.cancel();
    element.style.translate = original.translate;
    element.style.scale = original.scale;
    element.style.rotate = original.rotate;
    element.style.filter = original.filter;
    element.style.zIndex = original.zIndex;
    activeSlams.delete(element);
  };

  const frame = (now: number) => {
    const elapsed = now - start;

    // A stalled visible frame must still deliver the hit. A hidden document
    // has no audience for a late damage marker.
    if (elapsed >= totalMs) {
      if (!impactFired && document.visibilityState !== "hidden") onImpact();
      restore();
      return;
    }

    if (!impactFired && elapsed >= impactMs) {
      impactFired = true;
      onImpact();
    }

    // The path is authored in base milliseconds; pace stretches all of it.
    const pose = swingPoseAt(elapsed / speedMultiplier, band);
    const bow = SWING_BOW_PX * unit * pose.lift;
    element.style.translate = `${dx * pose.s + uy * bow}px ${dy * pose.s - ux * bow}px`;

    const scale = 1 + 0.24 * pose.lift;
    element.style.scale = `${scale * (1 + pose.squash * 0.6)} ${scale * (1 - pose.squash)}`;

    element.style.rotate = pose.roll !== 0 ? `${pose.roll.toFixed(2)}deg` : original.rotate;

    const shadow =
      pose.lift > 0.02
        ? `drop-shadow(${22 * unit * pose.lift}px ${34 * unit * pose.lift}px ${7 * unit}px rgba(0, 0, 0, ${(0.68 - 0.14 * pose.lift).toFixed(2)}))`
        : "";
    element.style.filter = shadow ? (ownFilter ? `${ownFilter} ${shadow}` : shadow) : ownFilter;

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
  return true;
}

/** How long a struck card takes to rock back to rest, before pace. */
export const CARD_KNOCKBACK_MS = 800;

/**
 * The struck card's knockback: pushed along the blow (`dirX`, `dirY`) and
 * pressed into the table, rocking as it settles back to rest; a bigger hit
 * rocks it further. Uses the independent `translate`/`rotate`/`scale`
 * properties and shares the slam's busy set, so the two never fight over one
 * element. Returns `false` if the element is already busy.
 */
export function applyCardKnockback(
  element: HTMLElement,
  dirX: number,
  dirY: number,
  amount: number,
  speedMultiplier: number,
): boolean {
  element = element.closest<HTMLElement>("[data-group-visual]") ?? element;
  if (activeSlams.has(element)) return false;
  activeSlams.add(element);

  const length = Math.hypot(dirX, dirY) || 1;
  const ux = dirX / length;
  const uy = dirY / length;
  // A blow from the left rocks the card clockwise first.
  const tiltDeg = (ux >= 0 ? 1 : -1) * Math.min(4 + 1.2 * amount, 11);
  const durationMs = CARD_KNOCKBACK_MS * speedMultiplier;
  const start = performance.now();

  const frame = (now: number) => {
    const elapsed = now - start;
    if (elapsed >= durationMs) {
      element.style.translate = "";
      element.style.rotate = "";
      element.style.scale = "";
      activeSlams.delete(element);
      return;
    }
    const k = elapsed / 1000 / speedMultiplier;
    const push = 9 * (1 - Math.exp(-k * 40)) * Math.exp(-k * 6);
    element.style.translate = `${ux * push}px ${uy * push}px`;
    element.style.rotate = `${tiltDeg * Math.exp(-k * 8) * Math.sin(k * 22)}deg`;
    element.style.scale = `${1 - 0.05 * (1 - Math.exp(-k * 50)) * Math.exp(-k * 9)}`;
    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
  return true;
}

type Dispose = () => void;
const combatMotions = new Set<Dispose>();
const travellingCards = new Map<number, { element: HTMLElement; x: number; y: number; w: number; h: number; angleDeg: number }[]>();
const combatVeils = new WeakMap<HTMLElement, { count: number; visibility: string }>();

/** Only explicit skip/teardown cancels motion, never queue pressure. */
export function cancelCombatMotions(): void {
  for (const dispose of [...combatMotions]) dispose();
}

export function travellingCard(id: number) {
  return travellingCards.get(id)?.at(-1);
}

export function ownCombatMotion(dispose: Dispose, signal?: AbortSignal): Dispose {
  const stop = () => {
    signal?.removeEventListener("abort", stop);
    combatMotions.delete(stop);
    dispose();
  };
  combatMotions.add(stop);
  signal?.addEventListener("abort", stop, { once: true });
  if (signal?.aborted) stop();
  return stop;
}

/** A no-travel/reduced-motion hit still owns a cancellable combat contact. */
export function scheduleCombatContact(hit: () => void, delay: number, signal?: AbortSignal): Dispose {
  if (signal?.aborted) return () => {};
  let stop = () => {};
  const timer = window.setTimeout(() => { stop(); hit(); }, delay);
  stop = ownCombatMotion(() => clearTimeout(timer), signal);
  return stop;
}

let combatCopySequence = 0;

/** Preserve rendered text, badges, inherited variables and filters, not just art. */
function combatCardCopy(source: HTMLElement): HTMLElement {
  const copy = source.cloneNode(true) as HTMLElement;
  const originals = [source, ...source.querySelectorAll<HTMLElement>("*")];
  const copies = [copy, ...copy.querySelectorAll<HTMLElement>("*")];
  const prefix = `combat-copy-${++combatCopySequence}-`;
  const ids = new Map<string, string>();
  for (const node of originals) if (node.id) ids.set(node.id, prefix + node.id);
  originals.forEach((node, index) => {
    const clone = copies[index];
    if (node.id) clone.id = ids.get(node.id)!;
    const style = getComputedStyle(node);
    for (let i = 0; i < style.length; i++) {
      const property = style.item(i);
      clone.style.setProperty(property, style.getPropertyValue(property));
    }
    for (const attribute of [...clone.attributes]) {
      if (attribute.name.startsWith("data-")) clone.removeAttribute(attribute.name);
    }
    clone.style.animation = "none";
    clone.style.transition = "none";
    clone.style.pointerEvents = "none";
  });
  // Keep SVG gradients/clip paths local to the copy, without duplicate ids or
  // references into an original which can unmount during the presentation.
  if (ids.size) for (const clone of copies) {
    for (const attribute of [...clone.attributes]) {
      if ((attribute.name === "href" || attribute.name === "xlink:href") && attribute.value.startsWith("#")) {
        const id = ids.get(attribute.value.slice(1));
        if (id) clone.setAttribute(attribute.name, `#${id}`);
      } else if (attribute.value.includes("url(")) {
        clone.setAttribute(attribute.name, attribute.value.replace(/url\(([^)]*)\)/g, (url: string) => {
          const id = /#([^"'()\s]+)/.exec(url)?.[1];
          return id && ids.has(id) ? url.replace(`#${id}`, `#${ids.get(id)}`) : url;
        }));
      }
    }
  }
  return copy;
}

/** One full member surface, outside board/HUD stacking contexts. Tap rotation
 * stays inside the screen-space perspective → pitch → roll → scale transform. */
export function applyCombatSlam(
  element: HTMLElement,
  objectId: number,
  targetX: number,
  targetY: number,
  pace: number,
  band: CombatStrikeBand,
  onImpact: () => void,
  signal?: AbortSignal,
): Dispose {
  if (signal?.aborted || !(pace > 0)) return () => {};
  const { pose, opacity } = measureSurface(element, { left: 0, top: 0 } as DOMRectReadOnly);
  const layoutW = element.offsetWidth || pose.w;
  const layoutH = element.offsetHeight || pose.h;
  const w = pose.w || layoutW;
  const h = pose.h || layoutH;
  const unit = h / DRAWN_CARD_HEIGHT_PX;
  const dx = targetX - pose.x;
  const dy = targetY - pose.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const layer = document.createElement("div");
  layer.dataset.combatStrike = String(objectId);
  layer.ariaHidden = "true";
  layer.inert = true;
  Object.assign(layer.style, { position: "fixed", inset: "0", pointerEvents: "none", zIndex: String(GAME_Z.handDrag) });
  const shadow = document.createElement("div");
  const motion = document.createElement("div");
  for (const node of [shadow, motion]) {
    Object.assign(node.style, { position: "absolute", width: `${w}px`, height: `${h}px`, left: `${pose.x - w / 2}px`, top: `${pose.y - h / 2}px`, borderRadius: "7px" });
  }
  Object.assign(shadow.style, { background: "#000", filter: `blur(${7 * unit}px)`, opacity: "0" });
  const turn = document.createElement("div");
  Object.assign(turn.style, { width: "100%", height: "100%", transform: `rotate(${pose.angleDeg}deg)` });
  // Another member may strike while their shared representative is veiled.
  const heldVeil = combatVeils.get(element);
  if (heldVeil) element.style.visibility = heldVeil.visibility;
  const copy = combatCardCopy(element);
  if (heldVeil) element.style.visibility = "hidden";
  const filters: string[] = [];
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const filter = getComputedStyle(node).filter;
    if (filter && filter !== "none") filters.push(filter);
  }
  Object.assign(copy.style, {
    position: "relative", left: "auto", top: "auto", margin: "0", width: `${layoutW}px`, height: `${layoutH}px`,
    transform: `scale(${w / layoutW}, ${h / layoutH})`, transformOrigin: "top left",
    translate: "none", rotate: "none", scale: "none", visibility: "visible",
    opacity: String(opacity), filter: filters.join(" ") || "none",
  });
  turn.append(copy);
  motion.append(turn);
  layer.append(shadow, motion);
  document.body.append(layer);
  // The remaining members still need their complete representative on the
  // table. Only a singleton's original is replaced by the travelling copy.
  const shared = (element.dataset.groupedIds ?? "").trim().includes(" ");
  const veil = shared ? null : combatVeils.get(element) ?? { count: 0, visibility: element.style.visibility };
  if (veil) {
    veil.count++;
    combatVeils.set(element, veil);
    element.style.visibility = "hidden";
  }
  const visible = { element: turn, x: pose.x, y: pose.y, w, h, angleDeg: pose.angleDeg };
  const travelling = travellingCards.get(objectId) ?? [];
  travelling.push(visible);
  travellingCards.set(objectId, travelling);
  const start = performance.now();
  let frameId = 0;
  let stopped = false;
  const draw = (t: number) => {
    const p = swingPoseAt(t, band, true);
    const bow = SWING_BOW_PX * unit * p.lift;
    const x = dx * p.s + uy * bow;
    const y = dy * p.s - ux * bow;
    const scale = 1 + .24 * p.lift;
    motion.style.translate = `${x}px ${y}px`;
    motion.style.transform = `perspective(${PERSPECTIVE_PX * unit}px) rotate3d(${-uy}, ${ux}, 0, ${p.pitch}deg) rotate(${p.roll}deg) scale(${scale * (1 + p.squash * .6)}, ${scale * (1 - p.squash)})`;
    shadow.style.translate = `${x + 22 * unit * p.lift}px ${y + 34 * unit * p.lift}px`;
    shadow.style.transform = `scale(${1 + .12 * p.lift})`;
    shadow.style.opacity = p.lift > .02 ? String(.68 - .14 * p.lift) : "0";
    visible.x = pose.x + x;
    visible.y = pose.y + y;
    visible.w = w * scale * (1 + p.squash * .6);
    visible.h = h * scale * (1 - p.squash);
    visible.angleDeg = pose.angleDeg + p.roll;
  };
  // Life ticks and markers share nominal contact, not the next rAF arrival.
  const contact = window.setTimeout(() => {
    if (stopped) return;
    draw(band.flightMs);
    onImpact();
  }, band.flightMs * pace);
  const stop = ownCombatMotion(() => {
    if (stopped) return;
    stopped = true;
    clearTimeout(contact);
    cancelAnimationFrame(frameId);
    layer.remove();
    travelling.splice(travelling.indexOf(visible), 1);
    if (!travelling.length) travellingCards.delete(objectId);
    if (veil && --veil.count === 0) {
      element.style.visibility = veil.visibility;
      combatVeils.delete(element);
    }
  }, signal);
  const frame = (now: number) => {
    if (stopped) return;
    const elapsed = (now - start) / pace;
    if (elapsed >= band.flightMs + band.returnMs) { stop(); return; }
    draw(elapsed);
    frameId = requestAnimationFrame(frame);
  };
  frameId = requestAnimationFrame(frame);
  return stop;
}

interface RecoilPart { x: number; y: number; rock: number; press: number }
interface RecoilSurface {
  original: { translate: string; rotate: string; scale: string };
  parts: Set<RecoilPart>;
}
const recoils = new WeakMap<HTMLElement, RecoilSurface>();

/** Same complete DOM defender in both styles. Concurrent blows finish
 * independently; translation is converted out of any turned parent's axes. */
export function applyCombatKnockback(
  element: HTMLElement,
  dirX: number,
  dirY: number,
  band: CombatStrikeBand,
  pace: number,
  signal?: AbortSignal,
): Dispose {
  if (signal?.aborted || !(pace > 0)) return () => {};
  element = element.closest<HTMLElement>("[data-group-visual]") ?? element;
  const surface = recoils.get(element) ?? {
    original: { translate: element.style.translate, rotate: element.style.rotate, scale: element.style.scale },
    parts: new Set<RecoilPart>(),
  };
  recoils.set(element, surface);
  const parent = element.parentElement;
  const geometry = parent ? measureSurface(parent, { left: 0, top: 0 } as DOMRectReadOnly).pose : null;
  const angle = (geometry?.angleDeg ?? 0) * Math.PI / 180;
  const sx = parent?.offsetWidth ? (geometry?.w ?? parent.offsetWidth) / parent.offsetWidth : 1;
  const sy = parent?.offsetHeight ? (geometry?.h ?? parent.offsetHeight) / parent.offsetHeight : 1;
  const length = Math.hypot(dirX, dirY) || 1;
  const ux = (Math.cos(angle) * dirX + Math.sin(angle) * dirY) / length / (sx || 1);
  const uy = (-Math.sin(angle) * dirX + Math.cos(angle) * dirY) / length / (sy || 1);
  const weight = band.arc <= .4 ? .25 : band.arc <= .6 ? .5 : band.arc <= .85 ? .75 : 1;
  const part: RecoilPart = { x: 0, y: 0, rock: 0, press: 1 };
  surface.parts.add(part);
  const paint = () => {
    let x = 0, y = 0, rock = 0, press = 1;
    for (const p of surface.parts) { x += p.x; y += p.y; rock += p.rock; press *= p.press; }
    const baseTranslate = surface.original.translate === "none" ? "" : surface.original.translate;
    element.style.translate = `calc(${baseTranslate.split(" ")[0] || "0px"} + ${x}px) calc(${baseTranslate.split(" ")[1] || "0px"} + ${y}px)`;
    element.style.rotate = `calc(${surface.original.rotate && surface.original.rotate !== "none" ? surface.original.rotate : "0deg"} + ${rock}deg)`;
    const [bx = 1, by = bx] = (surface.original.scale && surface.original.scale !== "none" ? surface.original.scale : "1").split(" ").map(Number);
    element.style.scale = `${bx * press} ${by * press}`;
  };
  const start = performance.now();
  let frameId = 0;
  let stopped = false;
  const stop = ownCombatMotion(() => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frameId);
    surface.parts.delete(part);
    if (surface.parts.size) paint();
    else {
      Object.assign(element.style, surface.original);
      recoils.delete(element);
    }
  }, signal);
  const frame = (now: number) => {
    if (stopped) return;
    const k = (now - start) / pace / 1000;
    if (k >= .8) { stop(); return; }
    const push = (7 + 8 * weight) * (1 - Math.exp(-k * 40)) * Math.exp(-k * 6);
    part.x = ux * push;
    part.y = uy * push;
    part.rock = (4 + 7 * weight) * Math.exp(-k * 8) * Math.sin(k * 22);
    part.press = 1 - .05 * (1 - Math.exp(-k * 50)) * Math.exp(-k * 9);
    paint();
    frameId = requestAnimationFrame(frame);
  };
  frameId = requestAnimationFrame(frame);
  return stop;
}
