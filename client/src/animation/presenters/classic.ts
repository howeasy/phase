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
import { selectCastableZoneObjects } from "../../hooks/useCastableZoneObjects.ts";
import { currentSnapshot } from "../../hooks/useGameDispatch.ts";
import { getPerspectivePlayerId } from "../../hooks/usePlayerId.ts";
import { organizeCards } from "../../components/modal/cardChoice/gridSelection.ts";
import { pendingCastObjectId } from "../../viewmodel/pendingCast.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import type { VfxQuality } from "../types.ts";
import type {
  ActiveCastArc,
  ActiveFizzle,
  ActiveFloat,
  ActiveHandDraw,
  ActiveMeldForge,
  ActiveMillReveal,
  ActiveReveal,
  ActiveRippleReveal,
  CardRect,
  ClassicPresenter,
  DeathClone,
  FizzleRequest,
  HandDrawRequest,
  MeldForgeRequest,
  PendingDeath,
  PendingDeathRequest,
  Point,
  QuietRemoval,
  QuietRemovalRequest,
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
let quietRemovalIdCounter = 0;
let fizzleIdCounter = 0;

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

/** The hand the pending commit will display for `ownerId`, in the player's
 *  organized order: the engine's committed hand run through the same
 *  `organizeCards` pipeline PlayerHand renders, with the hand's persisted sort
 *  and ephemeral hide-filter. `null` before the post-event state exists, or for
 *  an owner with no committed hand. */
function committedDisplayedHand(ownerId: number): number[] | null {
  const state = useAnimationStore.getState().animationNewState;
  const hand = state?.players[ownerId]?.hand;
  if (!state || !hand) return null;
  // PlayerHand leaves the card a pending cast is holding on the stack out of
  // the hand it displays; the committed fan is sized the same way.
  const store = useGameStore.getState();
  const pendingObjectId = pendingCastObjectId(
    store.waitingFor,
    store.gameState?.pending_cast,
  );
  // The playable filter reads the engine's legal actions for the state this
  // commit displays — the incoming snapshot's, captured with that same state.
  // The store's own map still describes the state BEFORE the draw, where a
  // drawn card does not yet exist; using it would filter the card out of the
  // committed fan. Legality is never inferred from the objects.
  const playableIds = new Set(
    Object.keys(useAnimationStore.getState().animationLegalActionsByObject ?? {}).map(Number),
  );
  return organizeCards(
    hand.filter((id) => state.objects[id] != null && id !== pendingObjectId),
    state.objects,
    {
      sort: usePreferencesStore.getState().handSort,
      filter: useUiStore.getState().handFilter,
      query: "",
      group: "none",
      playableIds,
    },
  ).ordered;
}

/** The contract variables the hand's sizing expressions resolve through; a hand
 *  scope may redefine them (split opponent seats do, and the game page scopes
 *  the fan's width budget to what the corner column leaves). */
const CARD_SIZE_VARIABLES = [
  "--card-w",
  "--card-h",
  "--hand-card-scale",
  "--hand-fan-width-budget",
] as const;

/** Castable wing cards currently rendered in one player's fan. */
function countFanSection(fan: HTMLElement, zone: "Exile" | "Graveyard"): number {
  return fan.querySelectorAll<HTMLElement>(`[data-zone-fan-card="${zone}"]`).length;
}

interface CommittedFanCounts {
  exile: number;
  graveyard: number;
  companion: number;
}

/**
 * The castable exile/graveyard wings and the companion the pending commit will
 * show. Wings come from the incoming snapshot's state and legal result through
 * the same pure selection `PlayerHand` renders with — the engine's legal
 * actions, never today's DOM and never a client-inferred rule. `null` before
 * that snapshot exists, when the measurement must keep today's counts.
 */
function committedFanCounts(ownerId: number): CommittedFanCounts | null {
  const { animationNewState, animationLegalActionsByObject } = useAnimationStore.getState();
  const player = animationNewState?.players[ownerId];
  if (!animationNewState || !player) return null;
  return {
    exile: selectCastableZoneObjects(
      animationNewState,
      animationLegalActionsByObject,
      "exile",
      ownerId,
    ).length,
    graveyard: selectCastableZoneObjects(
      animationNewState,
      animationLegalActionsByObject,
      "graveyard",
      ownerId,
    ).length,
    companion: player.companion && !player.companion.used ? 1 : 0,
  };
}

/**
 * The viewport rect the card drawn at `slotIndex` of `drawCount` will occupy
 * once the step commits.
 *
 * The measurement never touches the live hand. It builds an inert clone of the
 * fan's row — the same flex element, placed at the hand container's own centre
 * and resting edge, holding one card-sized slot per committed card — hides it,
 * and measures the slot there. The clone is removed in the same synchronous
 * pass. No live node is detached, restyled or reordered, so a pressed card
 * keeps pointer capture throughout.
 *
 * A clone of today's children alone cannot show the committed row: the hand's
 * membership changes (the organizer's sort and hide-filter, departing cards),
 * the castable exile/graveyard wings change (engine legality at commit), and the
 * overlap, tilt, arc and responsive width all change with the final count. The
 * row is therefore built at the committed counts — the displayed hand from
 * `committedDisplayedHand`, the wings from the incoming snapshot through the
 * same pure selection `PlayerHand` renders with (`selectCastableZoneObjects`) —
 * and each slot takes its width from the same `--hand-card-*` variables and its
 * margin/arc from the same `handCardMarginLeft` / `handFanGeometry` helpers the
 * cards render with. Only the row element, its classes and its animated lift are
 * copied from the live fan; where it sits comes from the hand container.
 *
 * The player's own hand is displayed through its organizer's sort and
 * hide-filter (`organizeCards`), so with `drawnObjectId` the card's committed
 * slot is its position in that displayed order, and a draw the filter removes
 * does not grow the fan. Without it (or before the post-event state exists),
 * the step's draws are placed after today's cards in draw order, which is the
 * committed order when nothing is organized.
 *
 * `null` when the hand is not laid out (no fan on this viewport), when a
 * committed hand shows no hand cards at all, or when a measurement fails:
 * callers fall back to the owner's HUD.
 */
export function measureHandSlot(
  ownerId: number,
  slotIndex: number,
  drawCount: number,
  drawnObjectId?: number,
): CardRect | null {
  let clone: HTMLElement | null = null;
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
    // The hand the commit will display, from the organizer's own pipeline. Only
    // the player's own hand is organized; an opponent's hand is engine order,
    // which is already what its fan renders.
    const displayed = local && drawnObjectId !== undefined
      ? committedDisplayedHand(ownerId)
      : null;
    if (displayed && displayed.length === 0) return null;
    // The committed hand decides the fan's real count: a draw the hide-filter
    // removes adds no card and must not widen the row. Without it, this step's
    // draws go after today's cards in draw order.
    const draws = displayed ? 0 : Math.max(drawCount, slotIndex + 1);
    const finalHandCount = displayed ? displayed.length : handCards + draws;
    if (finalHandCount === 0) return null;

    // The wings and companion are decided at commit, not by today's DOM: a card
    // milled into the graveyard may become castable, and one cast out of it may
    // stop being. Read them from the incoming snapshot's state and legal result
    // — the same inputs PlayerHand will render from — through the hook's own
    // selection. Before that snapshot exists, today's row is the only authority.
    const committed = local ? committedFanCounts(ownerId) : null;
    const exileToday = local ? countFanSection(fan, "Exile") : 0;
    const graveyardToday = local ? countFanSection(fan, "Graveyard") : 0;
    const chromeToday = local
      ? fan.children.length - handCards - exileToday - graveyardToday
      : 0;
    const exileCount = committed?.exile ?? exileToday;
    const graveyardCount = committed?.graveyard ?? graveyardToday;
    const companionCount = committed?.companion ?? chromeToday;
    const finalTotal = local
      ? exileCount + finalHandCount + graveyardCount + companionCount
      : finalHandCount;

    const metrics = handFanVerticalMetrics(
      isCompactHeightViewport(),
      local ? 1 : OPPONENT_HAND_VERTICAL_SCALE,
    );
    const fanGeometry = handFanGeometry(
      finalTotal,
      local ? "--hand-card-w" : "--opponent-hand-card-w",
      metrics.arcScale,
    );
    const sizing = local
      ? playerHandFanSizingStyle(finalTotal)
      : opponentHandFanSizingStyle();

    // The inert row: the fan's own element and classes, with its animated lift
    // copied so the slots land where the committed cards will paint. The hand
    // row is top-anchored in a constant-height player row and centred by its
    // parent, so the container's top and centre — not today's row width — are
    // what the commit keeps; the row takes its committed content width and is
    // centred there. An opponent's container is its own fan, so its padding is
    // inside the clone; the player's fan is a child, so the container's top
    // inset is added. `opacity: 0` and `pointer-events: none` keep the clone out
    // of sight and out of every gesture; its attribute hooks are stripped so no
    // selector for the live hand can resolve it.
    const containerBox = container.getBoundingClientRect();
    const containerStyle = container.ownerDocument.defaultView?.getComputedStyle(container);
    const containerTopInset = (parseFloat(containerStyle?.borderTopWidth ?? "") || 0)
      + (parseFloat(containerStyle?.paddingTop ?? "") || 0);
    const row = fan.cloneNode(false) as HTMLElement;
    clone = row;
    row.removeAttribute("data-hand-fan");
    row.removeAttribute("data-opponent-hand");
    row.removeAttribute("id");
    row.setAttribute("data-hand-measure-clone", "");
    row.setAttribute("aria-hidden", "true");
    row.style.position = "fixed";
    row.style.top = `${containerBox.top + (local ? containerTopInset : 0)}px`;
    // Content-box keeps `max-content` the content width: the opponent container
    // carries horizontal padding, and its committed cards are centred in that
    // content width.
    row.style.boxSizing = "content-box";
    row.style.width = "max-content";
    row.style.margin = "0";
    row.style.pointerEvents = "none";
    row.style.opacity = "0";
    row.style.zIndex = "-1";
    for (const [property, value] of Object.entries(sizing)) {
      row.style.setProperty(property, String(value));
    }
    // The sizing expressions resolve through `--card-w` / `--card-h` /
    // `--hand-card-scale`, and the hand's own scope may redefine them (a split
    // opponent seat sets its own card width). The clone lives outside that
    // scope, so carry the container's computed values across.
    if (containerStyle) {
      for (const property of CARD_SIZE_VARIABLES) {
        const value = containerStyle.getPropertyValue(property);
        if (value) row.style.setProperty(property, value);
      }
    }

    const cardWidth = `var(${local ? "--hand-card-w" : "--opponent-hand-card-w"})`;
    const cardHeight = `var(${local ? "--hand-card-h" : "--opponent-hand-card-h"})`;
    /** One committed slot: card-sized and hidden, with the margin and resting
     *  transform the real card at `position` takes. These are the only nodes
     *  the measurement reads. */
    const slot = (position: number, sectionIndex: number): HTMLElement => {
      const card = document.createElement("div");
      card.setAttribute("data-hand-measure-card", "");
      card.style.width = cardWidth;
      card.style.height = cardHeight;
      card.style.marginLeft = String(handCardMarginLeft(sectionIndex, fanGeometry));
      card.style.visibility = "hidden";
      // Hand cards rest below their layout box; keeping the committed fan's
      // arc and tilt on the slot lands the flight where the card paints.
      const lift = metrics.restingY + fanGeometry.arc(position);
      card.style.transform = local
        ? `translateY(${lift}px) rotate(${fanGeometry.rotation(position)}deg)`
        : `translateY(${-lift}px) rotate(${-fanGeometry.rotation(position)}deg)`;
      return card;
    };

    // The drawn card's committed slot. A card the hide-filter removes has no
    // slot in the committed fan, so it aims at the last one the fan shows.
    let targetIndex: number;
    if (displayed) {
      const found = drawnObjectId === undefined ? -1 : displayed.indexOf(drawnObjectId);
      targetIndex = found >= 0 ? found : displayed.length - 1;
    } else {
      if (draws <= 0) return null;
      targetIndex = handCards + Math.min(slotIndex, draws - 1);
    }

    let target: HTMLElement | null = null;
    // PlayerHand renders exile wing, hand, graveyard wing, companion in that
    // order; each section restarts the margin sequence with its own first card.
    // The arc/tilt position runs across the whole row. An opponent's fan is
    // engine order followed by its hand-size badge.
    if (local) {
      for (let index = 0; index < exileCount; index++) {
        row.append(slot(index, index));
      }
      for (let index = 0; index < finalHandCount; index++) {
        const card = slot(exileCount + index, index);
        row.append(card);
        if (index === targetIndex) target = card;
      }
      for (let index = 0; index < graveyardCount; index++) {
        row.append(slot(exileCount + finalHandCount + index, index));
      }
      for (let index = 0; index < companionCount; index++) {
        row.append(slot(exileCount + finalHandCount + graveyardCount + index, 0));
      }
    } else {
      for (let index = 0; index < finalHandCount; index++) {
        const card = slot(index, index);
        row.append(card);
        if (index === targetIndex) target = card;
      }
      // OpponentHand.tsx adds a hand-size badge once the hand holds MORE THAN
      // FIVE cards. It is a flex item in this row, so a draw crossing that
      // threshold widens the centered fan.
      if (finalHandCount > 5) {
        const badge = document.createElement("span");
        badge.className =
          "ml-2 rounded bg-gray-700 px-1.5 py-0.5 text-xs font-medium text-gray-300";
        badge.textContent = String(finalHandCount);
        row.append(badge);
      }
    }
    if (!target) return null;

    document.body.append(row);
    // Now that the committed row has its width, centre it on the container.
    row.style.left = `${
      containerBox.left + containerBox.width / 2 - row.getBoundingClientRect().width / 2
    }px`;
    // The player's container bottom-aligns its fan and has a minimum height
    // (`items-end`, `min-h-*`): cards shorter than that minimum sit below the
    // top inset by the difference.
    if (local && containerStyle) {
      const containerBottomInset = (parseFloat(containerStyle.borderBottomWidth) || 0)
        + (parseFloat(containerStyle.paddingBottom) || 0);
      const slack = Math.max(
        0,
        (parseFloat(containerStyle.minHeight) || 0)
          - row.offsetHeight - containerTopInset - containerBottomInset,
      );
      row.style.top = `${containerBox.top + containerTopInset + slack}px`;
    }
    const rect = target.getBoundingClientRect();
    const width = target.offsetWidth;
    const height = target.offsetHeight;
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
    clone?.remove();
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
  setQuietRemovals: (update: (previous: QuietRemoval[]) => QuietRemoval[]) => void;
  setReveals: (update: (previous: ActiveReveal[]) => ActiveReveal[]) => void;
  setCastArcs: (update: (previous: ActiveCastArc[]) => ActiveCastArc[]) => void;
  setMillReveals: (update: (previous: ActiveMillReveal[]) => ActiveMillReveal[]) => void;
  setHandDraws: (update: (previous: ActiveHandDraw[]) => ActiveHandDraw[]) => void;
  setRippleReveals: (update: (previous: ActiveRippleReveal[]) => ActiveRippleReveal[]) => void;
  setFizzles: (update: (previous: ActiveFizzle[]) => ActiveFizzle[]) => void;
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

  /** A player's HUD element, when that seat is on screen. */
  const playerHudRect = (playerId: number): DOMRect | null =>
    document.querySelector<HTMLElement>(`[data-player-hud="${playerId}"]`)?.getBoundingClientRect()
    ?? null;

  /** Query the actual DOM position of a player's HUD element. */
  const playerHudPosition = (playerId: number): Point => {
    const rect = playerHudRect(playerId);
    if (rect) {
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

    spawnQuietRemoval: (box: QuietRemovalRequest) => {
      const id = ++quietRemovalIdCounter;
      // The overlay owns the veil: it hides the card when this box starts, not
      // now — a staggered box renders nothing until its turn, and must leave
      // its card on the battlefield until then.
      deps.setQuietRemovals((previous) => [...previous, { id, ...box }]);
    },

    spawnReveal: (position, colors) => {
      const id = ++revealIdCounter;
      deps.setReveals((prev) => [...prev, { id, position, colors }]);
    },

    spawnCastArc: (from, to, snapshot, mode, timeScale, objectId, snapshotSeq) => {
      const id = ++castArcIdCounter;
      // The arc carries the card itself: hide its surfaces (hand, stack entry,
      // destination) until the arc lands, so no frame shows two copies.
      useAnimationStore.getState().veilFlight(objectId);
      deps.setCastArcs((previous) => [
        ...previous,
        { id, objectId, from, to, snapshot, mode, timeScale, snapshotSeq },
      ]);
    },

    spawnMillReveal: (cards, timing, from, to, timeScale) => {
      const id = ++millRevealIdCounter;
      deps.setMillReveals((prev) => [
        ...prev,
        { id, cards, timing, from, to, timeScale },
      ]);
    },

    spawnHandDraw: (draw: HandDrawRequest) => {
      const id = ++handDrawIdCounter;
      // The hand card mounts only when the step commits; keep it hidden until
      // this flight has landed so it does not play its own entrance over it.
      useAnimationStore.getState().veilFlight(draw.objectId);
      deps.setHandDraws((prev) => [...prev, { id, ...draw }]);
    },

    handSlotRect: (ownerId, slotIndex, drawCount, drawnObjectId) => {
      const measured = measureHandSlot(ownerId, slotIndex, drawCount, drawnObjectId);
      if (measured) return measured;
      const hud = playerHudPosition(ownerId);
      return { x: hud.x - 40, y: hud.y - 56, width: 80, height: 112 };
    },

    spawnRippleReveal: (cards, from, timeScale) => {
      const id = ++rippleRevealIdCounter;
      deps.setRippleReveals((prev) => [...prev, { id, cards, from, timeScale }]);
    },

    spawnFizzle: (fizzle: FizzleRequest) => {
      const id = ++fizzleIdCounter;
      deps.setFizzles((previous) => [...previous, { id, ...fizzle }]);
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
    exilePileRect: (ownerId) =>
      document.querySelector<HTMLElement>(`[data-exile-pile="${ownerId}"]`)?.getBoundingClientRect()
      ?? null,
    playerHudRect,

    scheduleStepTimeout: deps.scheduleStepTimeout,
  };
}
