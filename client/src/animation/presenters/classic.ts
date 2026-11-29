// ─── Classic presenter ───
// The DOM and particle presentation the overlay has always owned: floating
// numbers, reveals, arcs, mills, ripple fans, forge-and-flips, death clones,
// pending death images, shake and the step's timers. The presenter holds no
// React state; it writes through the setters the host hands it, and the
// elements' identity lives in the host's records, not here.

import { audioManager } from "../../audio/AudioManager.ts";
import { applyScreenShake } from "../../components/animation/ScreenShake.tsx";
import type { ParticleCanvasHandle } from "../../components/animation/ParticleCanvas.tsx";
import {
  OPPONENT_HAND_VERTICAL_SCALE,
  handCardMarginLeft,
  handFanGeometry,
  handFanVerticalMetrics,
  opponentHandFanSizingStyle,
  playerHandFanSizingStyle,
} from "../../components/hand/handFanPresentation.ts";
import { isCompactHeightViewport } from "../../hooks/useIsCompactHeight.ts";
import { currentSnapshot } from "../../hooks/useGameDispatch.ts";
import { getPerspectivePlayerId } from "../../hooks/usePlayerId.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import type { VfxQuality } from "../types.ts";
import type {
  ActiveCastArc,
  ActiveFloat,
  ActiveHandDraw,
  ActiveMeldForge,
  ActiveMillReveal,
  ActiveReveal,
  ActiveRippleReveal,
  CardRect,
  ClassicPresenter,
  DeathClone,
  HandDrawRequest,
  MeldForgeRequest,
  PendingDeath,
  PendingDeathRequest,
  Point,
  ScreenShakeIntensity,
} from "./types.ts";

let floatIdCounter = 0;
let revealIdCounter = 0;
let shatterIdCounter = 0;
let deathCloneIdCounter = 0;
let castArcIdCounter = 0;
let millRevealIdCounter = 0;
let handDrawIdCounter = 0;
let rippleRevealIdCounter = 0;
let meldForgeIdCounter = 0;

/** The next id for a death effect: a struck card's clone and a ready image's
 *  shatter share one sequence, as they did before the presenters split. */
export function nextDeathCloneId(): number {
  return ++deathCloneIdCounter;
}

/**
 * Resolve the rendered card element for an object id. Collapsed identical-
 * permanent groups (GroupedPermanent collapsed mode) render only their
 * representative card, which carries `data-grouped-ids` listing every id it
 * stands in for — so a non-rendered swarm member falls back to that
 * representative instead of resolving to nothing (no slam, no impact FX).
 */
function findCardElement(objectId: number): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>(`[data-object-id="${objectId}"]`) ??
    document.querySelector<HTMLElement>(`[data-grouped-ids~="${objectId}"]`)
  );
}

/**
 * The viewport rect the card drawn at `slotIndex` of `drawCount` will occupy
 * once the step commits. The eventual cards are not committed yet, so hidden
 * probes are laid out in the real fan and measured before any paint.
 *
 * The committed fan is sized by its FINAL card count — the overlap, the tilt,
 * the arc and the responsive card width all change with every added card — so
 * the whole prospective row is laid out at the geometry of `finalTotal`, not of
 * today's fan: the existing cards, wings and companion are given their final
 * margins and card sizing, anything the final count adds to the row (the
 * opponent's hand-size badge) is laid out too, and the target probe sits at its
 * committed position. Probes alone are not enough, because they would sit in a
 * row whose remaining cards kept today's widths and margins — and therefore the
 * wrong row width and centering. Every touched inline style and node is
 * restored in `finally`, so the live hand is exactly as before even when the
 * measurement throws.
 *
 * The player's hand container also hosts chrome outside the card row (the
 * organizer, the drop arrow), and its cards live in a nested fan element; the
 * cards are its direct children in render order (exile wing, hand, graveyard
 * wing, companion), so probes go before the element at the hand's own index.
 *
 * `null` when the hand is not laid out (no fan on this viewport), or when a
 * measurement fails: callers fall back to the owner's HUD.
 */
export function measureHandSlot(
  ownerId: number,
  slotIndex: number,
  drawCount: number,
): CardRect | null {
  const probes: HTMLElement[] = [];
  // Every inline style this function overrides to lay the row out at the
  // committed count, and every node it adds or edits. Restored in `finally`,
  // so the live hand is exactly as before even when a measurement throws
  // part-way through.
  type StyleOverride = {
    style: CSSStyleDeclaration;
    property: string;
    value: string;
    priority: string;
  };
  const overrides: StyleOverride[] = [];
  const override = (style: CSSStyleDeclaration, property: string, value: string): void => {
    overrides.push({
      style,
      property,
      value: style.getPropertyValue(property),
      priority: style.getPropertyPriority(property),
    });
    style.setProperty(property, value);
  };
  let addedBadge: HTMLElement | null = null;
  let badgeText: { node: Text; data: string } | null = null;
  try {
    const local = ownerId === getPerspectivePlayerId();
    const container = local
      ? document.querySelector<HTMLElement>("[data-player-hand]")
      : document.querySelector<HTMLElement>(`[data-opponent-hand="${ownerId}"]`);
    if (!container || container.offsetWidth === 0) return null;
    // The fan is the row the cards are laid out in (`[data-hand-fan]` on the
    // player's hand; an opponent's hand container is its own fan).
    const fan = local
      ? container.querySelector<HTMLElement>("[data-hand-fan]")
      : container;
    if (!fan) return null;

    const handCards = fan.querySelectorAll<HTMLElement>(
      local ? "[data-hand-card]" : "[data-opponent-hand-card]",
    ).length;
    const exileCount = local
      ? fan.querySelectorAll<HTMLElement>('[data-zone-fan-card="Exile"]').length
      : 0;
    // Every direct child of the player's fan is a wing, a hand card or the
    // companion; an opponent's fan also ends with a hand-size badge, which is
    // chrome, not a card.
    const currentTotal = local
      ? fan.children.length
      : fan.querySelectorAll<HTMLElement>("[data-opponent-hand-card]").length;
    // This step adds `drawCount` hand cards after them.
    const draws = Math.max(drawCount, slotIndex + 1);
    const finalTotal = currentTotal + draws;
    const metrics = handFanVerticalMetrics(
      isCompactHeightViewport(),
      local ? 1 : OPPONENT_HAND_VERTICAL_SCALE,
    );
    const fanGeometry = handFanGeometry(
      finalTotal,
      local ? "--hand-card-w" : "--opponent-hand-card-w",
      metrics.arcScale,
    );
    // The committed container is re-sized by `finalTotal`; the probe carries
    // that sizing itself so its width and overlap resolve against the final
    // card width, not today's.
    const sizing = local
      ? playerHandFanSizingStyle(finalTotal)
      : opponentHandFanSizingStyle();

    // Lay the cards that stay on screen out at the committed count too. A new
    // card changes the overlap fraction and the responsive width cap for the
    // WHOLE fan, so a row of today's cards plus final-geometry probes would
    // still be centered and spaced for today's count. The player's container
    // owns the card-size variables; an opponent's size is count-independent.
    // Width and margin are not transitioned (only the cards' transform is
    // animated), and everything below runs synchronously before paint, so the
    // next layout read sees the final values, not an in-between frame.
    if (local) {
      for (const [property, value] of Object.entries(sizing)) {
        override(container.style, property, String(value));
      }
      // PlayerHand renders exile wing, hand, graveyard wing, companion in that
      // order; each section restarts the margin sequence with its own first
      // card (the same `handCardMarginLeft` rule the cards render with), and
      // the companion always trails with margin 0.
      let handIndex = 0;
      let exileIndex = 0;
      let graveyardIndex = 0;
      for (const child of Array.from(fan.children) as HTMLElement[]) {
        const margin = child.hasAttribute("data-hand-card")
          ? handCardMarginLeft(handIndex++, fanGeometry)
          : child.getAttribute("data-zone-fan-card") === "Exile"
            ? handCardMarginLeft(exileIndex++, fanGeometry)
            : child.getAttribute("data-zone-fan-card") === "Graveyard"
              ? handCardMarginLeft(graveyardIndex++, fanGeometry)
              : 0;
        override(child.style, "margin-left", String(margin));
      }
    } else {
      const cards = (Array.from(fan.children) as HTMLElement[]).filter((child) =>
        child.hasAttribute("data-opponent-hand-card"),
      );
      cards.forEach((card, index) => {
        override(card.style, "margin-left", String(handCardMarginLeft(index, fanGeometry)));
      });
      // OpponentHand.tsx adds a hand-size badge once the hand holds MORE THAN
      // FIVE cards. It is a flex item in this row, so a draw crossing that
      // threshold widens the centered fan; lay it out (or refresh its text,
      // which can grow a digit) for the measurement.
      const badge = (Array.from(fan.children) as HTMLElement[]).find(
        (child) => !child.hasAttribute("data-opponent-hand-card"),
      );
      if (finalTotal > 5) {
        if (badge) {
          // The text node is React's: edit its data, never replace the node.
          const node = badge.firstChild;
          if (node instanceof Text) {
            badgeText = { node, data: node.data };
            node.data = String(finalTotal);
          }
        } else {
          const created = document.createElement("span");
          created.className =
            "ml-2 rounded bg-gray-700 px-1.5 py-0.5 text-xs font-medium text-gray-300";
          created.textContent = String(finalTotal);
          fan.append(created);
          addedBadge = created;
        }
      }
    }

    // Hand cards render between the exile wing and the first graveyard wing /
    // the companion, so the probes go there in draw order. An opponent's fan
    // puts its badge after the cards, so the same index lands before it.
    const reference = fan.children[local ? exileCount + handCards : handCards] ?? null;
    for (let index = 0; index < draws; index++) {
      const position = exileCount + handCards + index;
      const probe = document.createElement("div");
      probe.style.visibility = "hidden";
      probe.style.pointerEvents = "none";
      for (const [property, value] of Object.entries(sizing)) {
        probe.style.setProperty(property, String(value));
      }
      probe.style.width = local ? "var(--hand-card-w)" : "var(--opponent-hand-card-w)";
      probe.style.height = local ? "var(--hand-card-h)" : "var(--opponent-hand-card-h)";
      // The first card of the hand section carries no overlap; the rest tuck
      // under their predecessor exactly as the committed fan does.
      probe.style.marginLeft = String(handCardMarginLeft(handCards + index, fanGeometry));
      // Hand cards rest below their layout box; keeping the committed fan's
      // arc and tilt on the probe lands the flight where the card actually
      // paints.
      const lift = metrics.restingY + fanGeometry.arc(position);
      probe.style.transform = local
        ? `translateY(${lift}px) rotate(${fanGeometry.rotation(position)}deg)`
        : `translateY(${-lift}px) rotate(${-fanGeometry.rotation(position)}deg)`;
      fan.insertBefore(probe, reference);
      probes.push(probe);
    }
    const probe = probes[Math.min(slotIndex, probes.length - 1)];
    const rect = probe.getBoundingClientRect();
    const width = probe.offsetWidth;
    const height = probe.offsetHeight;
    if (width <= 0 || height <= 0) return null;
    return {
      x: rect.x + rect.width / 2 - width / 2,
      y: rect.y + rect.height / 2 - height / 2,
      width,
      height,
    };
  } catch {
    // A measurement must never cost the draw: the caller falls back to the HUD.
    return null;
  } finally {
    for (const item of probes) item.remove();
    addedBadge?.remove();
    if (badgeText) badgeText.node.data = badgeText.data;
    for (const { style, property, value, priority } of overrides) {
      if (value) style.setProperty(property, value, priority);
      else style.removeProperty(property);
    }
  }
}

/** A stable structural reference; the host owns the actual ref. */
export interface ElementRef<T> {
  readonly current: T | null;
}

export interface ClassicPresenterDeps {
  containerRef: ElementRef<HTMLDivElement>;
  particleRef: ElementRef<ParticleCanvasHandle>;
  pace: number;
  vfxQuality: VfxQuality;
  getPosition: (objectId: number) => DOMRect | undefined;
  setFloats: (update: (previous: ActiveFloat[]) => ActiveFloat[]) => void;
  setDeathClones: (update: (previous: DeathClone[]) => DeathClone[]) => void;
  setReveals: (update: (previous: ActiveReveal[]) => ActiveReveal[]) => void;
  setCastArcs: (update: (previous: ActiveCastArc[]) => ActiveCastArc[]) => void;
  setMillReveals: (update: (previous: ActiveMillReveal[]) => ActiveMillReveal[]) => void;
  setHandDraws: (update: (previous: ActiveHandDraw[]) => ActiveHandDraw[]) => void;
  setRippleReveals: (update: (previous: ActiveRippleReveal[]) => ActiveRippleReveal[]) => void;
  setMeldForges: (update: (previous: ActiveMeldForge[]) => ActiveMeldForge[]) => void;
  setVignette: (vignette: { damageAmount: number } | null) => void;
  addPendingDeath: (pending: PendingDeath) => void;
  scheduleStepTimeout: (callback: () => void, delay: number) => void;
}

export function createClassicPresenter(deps: ClassicPresenterDeps): ClassicPresenter {
  const objectRect = (objectId: number): DOMRect | null =>
    currentSnapshot.get(objectId) ??
    deps.getPosition(objectId) ??
    findCardElement(objectId)?.getBoundingClientRect() ??
    null;

  const objectPosition = (objectId: number): Point | null => {
    const rect = objectRect(objectId);
    return rect ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } : null;
  };

  /** Query the actual DOM position of a player's HUD element. */
  const playerHudPosition = (playerId: number): Point => {
    const el = document.querySelector(`[data-player-hud="${playerId}"]`);
    if (el) {
      const rect = el.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    }
    // Fallback: center of screen
    return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  };

  const screenShake = (intensity: ScreenShakeIntensity): void => {
    const element = deps.containerRef.current;
    if (element) applyScreenShake(element, intensity, deps.pace);
  };

  const particles: ClassicPresenter["particles"] = {
    explosion: (x, y, color) => deps.particleRef.current?.explosion(x, y, color),
    spellImpact: (x, y, color) => deps.particleRef.current?.spellImpact(x, y, color),
    playerDamage: (x, y, amount) => deps.particleRef.current?.playerDamage(x, y, amount),
    healEffect: (x, y, amount) => deps.particleRef.current?.healEffect(x, y, amount),
    summonBurst: (x, y, color) => deps.particleRef.current?.summonBurst(x, y, color),
    slamImpact: (x, y, amount) => deps.particleRef.current?.slamImpact(x, y, amount),
    forgeStrike: (x, y, strength) => deps.particleRef.current?.forgeStrike(x, y, strength),
    forgeHeat: (x, y, durationMs) => deps.particleRef.current?.forgeHeat(x, y, durationMs),
    damageFlurry: (fromPoints, to, hitCount, totalDamage, durationMs) =>
      deps.particleRef.current?.damageFlurry(
        fromPoints,
        to,
        hitCount,
        totalDamage,
        durationMs,
      ),
  };

  return {
    spawnFloat: (position, value, color) => {
      const id = ++floatIdCounter;
      deps.setFloats((prev) => [...prev, { id, value, position, color }]);
    },

    spawnDeathClone: (position, cardName) => {
      const id = nextDeathCloneId();
      deps.setDeathClones((previous) => [...previous, { id, position, cardName }]);
    },

    spawnReveal: (position, colors) => {
      const id = ++revealIdCounter;
      deps.setReveals((prev) => [...prev, { id, position, colors }]);
    },

    spawnCastArc: (from, to, snapshot, mode, timeScale) => {
      const id = ++castArcIdCounter;
      deps.setCastArcs((previous) => [
        ...previous,
        { id, from, to, snapshot, mode, timeScale },
      ]);
    },

    spawnMillReveal: (cards, startIndex, from, to, timeScale) => {
      const id = ++millRevealIdCounter;
      deps.setMillReveals((prev) => [
        ...prev,
        { id, cards, startIndex, from, to, timeScale },
      ]);
    },

    spawnHandDraw: (draw: HandDrawRequest) => {
      const id = ++handDrawIdCounter;
      // The hand card mounts only when the step commits; keep it hidden until
      // this flight has landed so it does not play its own entrance over it.
      useAnimationStore.getState().veilFlight(draw.objectId);
      deps.setHandDraws((prev) => [...prev, { id, ...draw }]);
    },

    handSlotRect: (ownerId, slotIndex, drawCount) => {
      const measured = measureHandSlot(ownerId, slotIndex, drawCount);
      if (measured) return measured;
      const hud = playerHudPosition(ownerId);
      return { x: hud.x - 40, y: hud.y - 56, width: 80, height: 112 };
    },

    spawnRippleReveal: (cards, from, timeScale) => {
      const id = ++rippleRevealIdCounter;
      deps.setRippleReveals((prev) => [...prev, { id, cards, from, timeScale }]);
    },

    spawnMeldForge: (forge: MeldForgeRequest) => {
      const id = ++meldForgeIdCounter;
      deps.setMeldForges((previous) => [...previous, { id, ...forge }]);
    },

    queuePendingDeath: (request: PendingDeathRequest) => {
      deps.addPendingDeath({
        id: ++shatterIdCounter,
        generation: request.generation,
        snapshot: request.snapshot,
        position: request.position,
        readinessDeadlineMs: request.readinessDeadlineMs,
        timeScale: request.timeScale,
      });
    },

    showVignette: (damageAmount) => deps.setVignette({ damageAmount }),
    clearVignette: () => deps.setVignette(null),

    /** A damage hit landing: its sound, number and shake, and for a player the
     *  vignette. The presenter adds its own particles. */
    landDamageHit: (position, amount, isPlayerTarget) => {
      audioManager.playSfx("DamageDealt");
      const id = ++floatIdCounter;
      deps.setFloats((prev) => [
        ...prev,
        { id, value: -amount, position, color: "#ef4444" },
      ]);

      if (deps.vfxQuality === "full" && deps.containerRef.current) {
        const intensity = amount >= 7 ? "heavy" : amount >= 4 ? "medium" : "light";
        applyScreenShake(deps.containerRef.current, intensity, deps.pace);
      }

      if (isPlayerTarget) {
        deps.setVignette({ damageAmount: amount });
        setTimeout(() => deps.setVignette(null), 500 * deps.pace);
      }
    },

    particles,
    screenShake,

    objectRect,
    snapshotRect: (objectId) => currentSnapshot.get(objectId),
    registryRect: (objectId) => deps.getPosition(objectId),
    objectPosition,
    playerHudPosition,
    damageTargetPosition: (target) =>
      "Player" in target
        ? playerHudPosition(target.Player)
        : (objectPosition(target.Object) ?? {
            x: window.innerWidth / 2,
            y: window.innerHeight / 2,
          }),
    center: (rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }),
    cardElement: findCardElement,
    pileRect: (pile, seat) =>
      document.querySelector<HTMLElement>(`[data-${pile}-pile="${seat}"]`)?.getBoundingClientRect() ??
      null,

    scheduleStepTimeout: deps.scheduleStepTimeout,
  };
}
