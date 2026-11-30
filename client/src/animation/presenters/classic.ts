// ─── Classic presenter ───
// The DOM and particle presentation the overlay has always owned: floating
// numbers, reveals, arcs, mills, ripple fans, forge-and-flips, death clones,
// pending death images, shake and the step's timers. The presenter holds no
// React state; it writes through the setters the host hands it, and the
// elements' identity lives in the host's records, not here.

import { audioManager } from "../../audio/AudioManager.ts";
import { applyScreenShake } from "../../components/animation/ScreenShake.tsx";
import { travellingCard } from "../../components/animation/CardSlamAnimation.tsx";
import { damageTier } from "../markerTiming";
import { flightOwnsLanding } from "../cardLanding.ts";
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
import { resolvePileSeat } from "../../viewmodel/gameStateView.ts";
import { pendingCastObjectId } from "../../viewmodel/pendingCast.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { stackArrivalPoint } from "../stackAnchor.ts";
import { cardSurfaceCopy } from "./boardMoments.ts";
import { measureSurface, posedRect, viewportVector } from "../../components/animation/cardVfx/cardAnchors.ts";
import { visiblePreEventSnapshot } from "../choreography/snapshots";
import {
  ACTIVATED_ABILITY_COPY_MS,
  ACTIVATED_ABILITY_DIP_PX,
  ATTACH_TUCK_MS,
  CONTROL_EDGE_DELAY_MS,
  CONTROL_EDGE_MS,
  CONTROL_SLIDE_MS,
  MOMENT_EASE_OUT,
  SEAT_LIFT_PX,
  SEAT_OUT_MARKER_WIDTH,
  activatedAbilityDipKeyframes,
  controlEdgeKeyframes,
  pacedMs,
  seatCloseTiming,
  shuffleRiffleOffset,
  shuffleRiffleTiming,
} from "../gapsMotion.ts";
import type { VfxQuality } from "../types.ts";
import type {
  ActiveAbilityCopy,
  ActiveAllTargetsFizzle,
  ActiveCastArc,
  ActiveCardTurn,
  ActiveFizzle,
  ActiveFloat,
  ActiveHandDraw,
  ActiveMeldForge,
  ActiveMillReveal,
  ActiveReveal,
  ActiveRippleReveal,
  AllTargetsFizzleRequest,
  CardTurnRequest,
  ClassicPresenter,
  DeathClone,
  FizzleRequest,
  HandDrawRequest,
  HandSlotLanding,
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
let allTargetsFizzleIdCounter = 0;
let cardTurnIdCounter = 0;
let abilityCopyIdCounter = 0;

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

/** A hand slot's box and the rotations its settled card holds, in viewport
 *  pixels. */
export interface HandSlotRect extends HandSlotLanding {
  /** Resting fan rotation of the committed slot. */
  angleDeg: number;
  /** The settled face's own rotation: an opponent's hand thumbnail is drawn
   *  turned 180° inside its slot. */
  facingDeg: number;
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
): HandSlotRect | null {
  let clone: HTMLElement | null = null;
  try {
    // The visible review row owns a mulligan's landing, not the hidden fan.
    const review = document.querySelector<HTMLElement>(
      `[data-mulligan-panel="open"] [data-mulligan-hand="${ownerId}"]`,
    );
    const sample = review?.querySelector<HTMLElement>("[data-mulligan-card]");
    const incoming = useAnimationStore.getState().animationNewState?.players[ownerId]?.hand;
    if (review && sample && incoming?.length && sample.offsetWidth > 0) {
      const row = review.cloneNode(false) as HTMLElement;
      clone = row;
      row.removeAttribute("data-mulligan-hand");
      row.setAttribute("aria-hidden", "true");
      const box = review.getBoundingClientRect();
      Object.assign(row.style, {
        position: "fixed", top: `${box.top}px`, left: `${box.left}px`,
        width: "max-content", minWidth: `${review.parentElement?.clientWidth ?? 0}px`,
        margin: "0", opacity: "0", pointerEvents: "none",
      });
      const index = Math.max(0, drawnObjectId === undefined
        ? incoming.length - drawCount + slotIndex : incoming.indexOf(drawnObjectId));
      for (let i = 0; i < incoming.length; i++) {
        const card = sample.cloneNode(false) as HTMLElement;
        card.removeAttribute("data-mulligan-card");
        Object.assign(card.style, {
          width: `${sample.offsetWidth}px`, height: `${sample.offsetHeight}px`,
          transform: "none", marginLeft: i === 0 ? "0" : "0.25rem",
        });
        row.append(card);
      }
      document.body.append(row);
      const target = row.children[index] as HTMLElement;
      const rect = target.getBoundingClientRect();
      const face = sample.querySelector<HTMLElement>("[data-card-face]");
      // Bottom-card buttons have padding; the flight replaces only the face.
      const insetX = ((sample.offsetWidth - (face?.offsetWidth ?? sample.offsetWidth)) / 2);
      const insetY = ((sample.offsetHeight - (face?.offsetHeight ?? sample.offsetHeight)) / 2);
      return { x: rect.x + insetX, y: rect.y + insetY,
        width: rect.width - 2 * insetX, height: rect.height - 2 * insetY,
        angleDeg: 0, facingDeg: 0 };
    }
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
    // Match each hand's committed membership, including departures in the same
    // snapshot. Only the local hand runs through the organizer.
    const displayed = drawnObjectId !== undefined
      ? local
        ? committedDisplayedHand(ownerId)
        : useAnimationStore.getState().animationNewState?.players[ownerId]?.hand ?? null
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
      angleDeg: (local ? fanGeometry.rotation(exileCount + targetIndex) : -fanGeometry.rotation(targetIndex)) || 0,
      // OpponentHand's thumbnail carries its own `rotate(180deg)` inside the
      // slot wrapper, so a revealed opponent card settles upside down for this
      // viewer. Carrying that facing lets the flight land as it will sit
      // instead of flipping upright at the commit. The local player's card face
      // is not turned.
      facingDeg: local ? 0 : 180,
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
  setAllTargetsFizzles: (
    update: (previous: ActiveAllTargetsFizzle[]) => ActiveAllTargetsFizzle[],
  ) => void;
  setCardTurns: (update: (previous: ActiveCardTurn[]) => ActiveCardTurn[]) => void;
  setAbilityCopies: (update: (previous: ActiveAbilityCopy[]) => ActiveAbilityCopy[]) => void;
  setMeldForges: (update: (previous: ActiveMeldForge[]) => ActiveMeldForge[]) => void;
  setVignette: (vignette: { damageAmount: number } | null) => void;
  addPendingDeath: (pending: PendingDeath) => void;
  scheduleStepTimeout: (callback: () => void, delay: number) => void;
}

/** Orphan cleanup starts after the queue drains. An active presentation may
 * legitimately take longer than the grace (for example a large board wipe). */
const MOMENT_COMMIT_GRACE_MS = 15_000;

/**
 * Keep one moment's animations on screen until their snapshot commits, then
 * drop them so the committed layout's own classes own the final state. This
 * is what makes a narrowed seat hand back to `max-w-[3.25rem]` without a
 * second visual pass, and what stops a forwarded `fill` from overriding a
 * reused card after the step.
 */
function cancelWhenCommitted(
  animations: ReadonlyArray<Pick<Animation, "cancel">>,
  snapshotSeq: number,
): void {
  if (snapshotSeq <= 0 || animations.length === 0) return;
  // A new session reuses the same DOM card for a different object; its
  // filled translate must not carry over.
  const sessionGeneration = useGameStore.getState().gameSessionGeneration;
  let stopped = false;
  let stopGame = () => {};
  let stopAnimation = () => {};
  let fallback: number | null = null;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    stopGame();
    stopAnimation();
    if (fallback !== null) {
      clearTimeout(fallback);
      fallback = null;
    }
  };
  const cancelAll = () => {
    for (const animation of animations) {
      try {
        animation.cancel();
      } catch {
        // A detached element's animation is already gone.
      }
    }
    stop();
  };
  const settle = () => {
    if (stopped) return;
    if (useGameStore.getState().gameSessionGeneration !== sessionGeneration) {
      cancelAll();
      return;
    }
    if (useGameStore.getState().lastCommittedSeq >= snapshotSeq) {
      cancelAll();
      return;
    }
    const state = useAnimationStore.getState();
    if (state.abandonedSnapshotSeq >= snapshotSeq) {
      cancelAll();
    } else if (state.isPlaying && fallback !== null) {
      clearTimeout(fallback);
      fallback = null;
    } else if (!state.isPlaying && fallback === null) {
      fallback = window.setTimeout(cancelAll, MOMENT_COMMIT_GRACE_MS);
    }
  };
  stopGame = useGameStore.subscribe(settle);
  stopAnimation = useAnimationStore.subscribe(settle);
  settle();
}

/** The on-screen surface standing in for `playerId`'s board: their area when
 *  rendered, else their split pane, else their plate (an off-screen seat). */
function playerBoardElement(playerId: number): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>(`[data-testid="player-area-${playerId}"]`)
    ?? document.querySelector<HTMLElement>(`[data-testid="opponent-seat-pane-${playerId}"]`)
    ?? document.querySelector<HTMLElement>(`[data-player-hud="${playerId}"]`)
  );
}

/**
 * Whether sliding `surface` toward `newController` would also carry permanents
 * that are not changing hands there: a collapsed pile's representative stands
 * in for every id in `data-grouped-ids`, and only a pile that moves whole may
 * slide itself. Without the committed state to say so, a shared surface stays
 * where it is.
 */
function sharesSurfaceWithStaying(surface: HTMLElement, newController: number): boolean {
  const members = (surface.dataset.groupedIds ?? "").split(/\s+/).filter(Boolean).map(Number);
  if (members.length < 2) return false;
  const committed = useAnimationStore.getState().animationNewState;
  return members.some((id) => committed?.objects[id]?.controller !== newController);
}

/** A split seat's pane, when that seat is drawn as one. */
function seatPane(playerId: number): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="opponent-seat-pane-${playerId}"]`);
}

/** The permanent surfaces a seat's close lifts: what is rendered on its pane
 *  (else its board), never one per object a collapsed pile stands for. */
function seatCards(playerId: number): HTMLElement[] {
  const board = seatPane(playerId) ?? playerBoardElement(playerId);
  return board ? Array.from(board.querySelectorAll<HTMLElement>("[data-permanent-card]")) : [];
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
    playerDamage: (x, y, amount, pace) => deps.particleRef.current?.playerDamage(x, y, amount, pace),
    healEffect: (x, y, amount) => deps.particleRef.current?.healEffect(x, y, amount),
    summonBurst: (x, y, color) => deps.particleRef.current?.summonBurst(x, y, color),
    slamImpact: (x, y, amount, pace) => deps.particleRef.current?.slamImpact(x, y, amount, pace),
    forgeStrike: (x, y, strength) => deps.particleRef.current?.forgeStrike(x, y, strength),
    forgeHeat: (x, y, durationMs) => deps.particleRef.current?.forgeHeat(x, y, durationMs),
  };

  return {
    spawnFloat: (position, value, color, pace) => {
      const id = ++floatIdCounter;
      deps.setFloats((prev) => [...prev, { id, value, position, color, pace }]);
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

    spawnCastArc: (from, to, snapshot, mode, timeScale, objectId, snapshotSeq, destinationPose) => {
      const id = ++castArcIdCounter;
      // The arc carries the card itself: hide its surfaces (hand, stack entry,
      // destination) until the arc lands, so no frame shows two copies.
      if (mode === "resolve-permanent" || mode === "fetch") flightOwnsLanding(objectId, snapshotSeq);
      useAnimationStore.getState().veilFlight(objectId);
      deps.setCastArcs((previous) => [
        ...previous,
        { id, objectId, from, to, snapshot, mode, timeScale, snapshotSeq, destinationPose },
      ]);
    },

    spawnMillReveal: (cards, timing, from, to, timeScale, snapshotSeq) => {
      const id = ++millRevealIdCounter;
      deps.setMillReveals((prev) => [
        ...prev,
        { id, cards, timing, from, to, timeScale, snapshotSeq },
      ]);
    },

    spawnAbilityCopy: (copy) => {
      const element = findCardElement(copy.sourceId);
      const source = objectRect(copy.sourceId);
      // Off screen there is no card to dip or measure: the committed entry
      // shows the result without a flight.
      if (!element || !source) return;
      const box = posedRect(source, element);
      const dip = viewportVector(element, 0, -ACTIVATED_ABILITY_DIP_PX);
      if (typeof element.animate === "function") {
        element.animate(activatedAbilityDipKeyframes(`${dip.x === 0 ? "0" : `${dip.x}px`} ${dip.y}px`), {
          duration: pacedMs(ACTIVATED_ABILITY_COPY_MS, copy.timeScale),
          easing: MOMENT_EASE_OUT,
          fill: "none",
        });
      }
      // The copy carries the card: hide the entry it becomes until the copy
      // lands and the presented snapshot commits, so no frame shows both.
      useAnimationStore.getState().veilFlight(copy.stackEntryId);
      const id = ++abilityCopyIdCounter;
      deps.setAbilityCopies((previous) => [
        ...previous,
        {
          id,
          ...copy,
          from: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
          // The real entry mounts only at the commit, under the flight's veil.
          to: stackArrivalPoint(),
          size: { width: box.width, height: box.height },
          angleDeg: box.angleDeg,
        },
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
      if (ownerId !== getPerspectivePlayerId()) {
        const seat = resolvePileSeat(useGameStore.getState().gameState, "library", ownerId);
        const library = document.querySelector<HTMLElement>(`[data-library-pile="${seat}"]`);
        const rect = library?.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0) {
          return { ...posedRect(rect, library), facingDeg: 180 };
        }
        const hud = playerHudRect(ownerId);
        if (!hud || hud.width <= 0 || hud.height <= 0) return null;
        const width = 24, height = 34, gap = 6;
        const column = document.querySelector<HTMLElement>("[data-corner-column]")?.getBoundingClientRect();
        const bounds = column && column.width > 0 && column.height > 0 ? column
          : new DOMRect(0, 0, window.innerWidth, window.innerHeight);
        const plates = Array.from(document.querySelectorAll<HTMLElement>("[data-player-hud]"),
          (element) => element.getBoundingClientRect());
        const candidates = [
          { x: hud.right + gap, y: hud.top + (hud.height - height) / 2 },
          { x: hud.left + (hud.width - width) / 2, y: hud.bottom + gap },
          { x: hud.left + (hud.width - width) / 2, y: hud.top - height - gap },
          { x: hud.left - width - gap, y: hud.top + (hud.height - height) / 2 },
        ];
        const cue = candidates.find(({ x, y }) =>
          x >= bounds.left && y >= bounds.top && x + width <= bounds.right && y + height <= bounds.bottom
          && plates.every((plate) => plate.width <= 0 || plate.height <= 0
            || x + width <= plate.left || x >= plate.right || y + height <= plate.top || y >= plate.bottom));
        return cue ? { ...cue, width, height, angleDeg: 0, facingDeg: 180, cue: "seat" } : null;
      }
      const hud = playerHudPosition(ownerId);
      return { x: hud.x - 40, y: hud.y - 56, width: 80, height: 112 };
    },

    spawnRippleReveal: (cards, from, timeScale, snapshotSeq) => {
      const id = ++rippleRevealIdCounter;
      deps.setRippleReveals((prev) => [...prev, { id, cards, from, timeScale, snapshotSeq }]);
    },

    spawnFizzle: (fizzle: FizzleRequest) => {
      const id = ++fizzleIdCounter;
      deps.setFizzles((previous) => [...previous, { id, ...fizzle }]);
    },

    spawnAllTargetsFizzle: (fizzle: AllTargetsFizzleRequest) => {
      const id = ++allTargetsFizzleIdCounter;
      deps.setAllTargetsFizzles((previous) => [...previous, { id, ...fizzle }]);
    },

    spawnCardTurn: (turn: CardTurnRequest) => {
      const id = ++cardTurnIdCounter;
      // The overlay paints both faces over the card's square; the real
      // permanent must not show through beside it, nor return its old face
      // when the turn ends before the step commits.
      useAnimationStore.getState().veilFlight(turn.objectId);
      deps.setCardTurns((previous) => [...previous, { id, ...turn }]);
    },

    spawnAttachmentTuck: (attachmentId, target, timeScale, snapshotSeq) => {
      const attachment = findCardElement(attachmentId);
      const attachmentRect = attachment?.getBoundingClientRect();
      const hostRect =
        "Object" in target ? findCardElement(target.Object)?.getBoundingClientRect() : playerHudRect(target.Player);
      if (!attachment || !attachmentRect || !hostRect) return;
      if (typeof attachment.animate !== "function") return;

      const from = { x: attachmentRect.x + attachmentRect.width / 2, y: attachmentRect.y + attachmentRect.height / 2 };
      const to = { x: hostRect.x + hostRect.width / 2, y: hostRect.y + hostRect.height / 2 };
      const { x: dx, y: dy } = viewportVector(attachment, to.x - from.x, to.y - from.y);

      // The attachment ends under the host visually, not over its face. A host
      // card carries `z-60` while hovered and `z-50` while attacking; one
      // above both is only for the duration of the tuck and is handed back by
      // the host's next render.
      const host = "Object" in target ? findCardElement(target.Object) : null;
      const hostZIndex = host?.style.zIndex ?? "";
      const attachmentZIndex = attachment.style.zIndex;
      if (host) {
        host.style.zIndex = "61";
        attachment.style.zIndex = "60";
      }

      const animation = attachment.animate(
        [
          { translate: "0 0" },
          { translate: `${dx}px ${dy}px` },
        ],
        {
          duration: pacedMs(ATTACH_TUCK_MS, timeScale),
          easing: MOMENT_EASE_OUT,
          fill: "forwards",
        },
      );
      // The tuck's own clock is the step's whole duration, so handing the
      // stacking order back when it finishes cannot uncover the host early.
      // The filled transform stays until the commit lets Framer measure the
      // card where it now sits instead of replaying the move; abandonment
      // cancels it so a reused card cannot keep the offset.
      const restoreStacking = () => {
        if (host) host.style.zIndex = hostZIndex;
        attachment.style.zIndex = attachmentZIndex;
      };
      animation.onfinish = restoreStacking;
      animation.oncancel = restoreStacking;
      cancelWhenCommitted([animation], snapshotSeq);
    },

    spawnControlSlide: (objectId, newController, timeScale, showEdge, snapshotSeq) => {
      const surface = findCardElement(objectId);
      const start = surface?.getBoundingClientRect();
      const board = playerBoardElement(newController);
      if (!surface || !start || !board) return;
      // A collapsed pile's one rendered card stands in for every identical
      // permanent in it. When some of them stay, translating it would carry
      // the old controller's remaining permanents away too, so the moving
      // permanent slides as a display-only copy and the pile stays put.
      const copy = sharesSurfaceWithStaying(surface, newController)
        ? cardSurfaceCopy(surface, posedRect(start, surface), visiblePreEventSnapshot(objectId)?.cardName ?? null)
        : null;
      const element = copy ?? surface.closest<HTMLElement>("[data-group-visual]") ?? surface;
      if (typeof element.animate !== "function") {
        copy?.remove();
        return;
      }
      const end = board.getBoundingClientRect();
      const { x: dx, y: dy } = viewportVector(element,
        end.x + end.width / 2 - (start.x + start.width / 2),
        end.y + end.height / 2 - (start.y + start.height / 2));

      const animations: Array<Pick<Animation, "cancel">> = [
        element.animate(
          [
            { translate: "0 0" },
            { translate: `${dx}px ${dy}px` },
          ],
          {
            duration: pacedMs(CONTROL_SLIDE_MS, timeScale),
            easing: MOMENT_EASE_OUT,
            fill: "forwards",
          },
        ),
      ];
      if (showEdge && typeof board.animate === "function") {
        animations.push(
          board.animate(controlEdgeKeyframes(), {
            duration: pacedMs(CONTROL_EDGE_MS, timeScale),
            delay: pacedMs(CONTROL_EDGE_DELAY_MS, timeScale),
            easing: "ease-in-out",
            fill: "none",
          }),
        );
      }
      // Both animations finish inside the step; the old element is replaced
      // at the commit, and the filled transform stays until then so Framer
      // measures it at the destination rather than starting a second slide.
      // A commit or an abandoned step cancels it, so a reused card cannot
      // keep the offset.
      if (copy) {
        // The copy rests at the destination until that same moment, standing
        // in for the permanent the commit has not mounted yet; the commit, an
        // abandoned step and a session change each remove it. With no commit
        // to wait for, it goes when its slide ends.
        animations.push({ cancel: () => copy.remove() });
        if (snapshotSeq <= 0) {
          const slide = animations[0] as Animation;
          slide.onfinish = () => copy.remove();
          slide.oncancel = () => copy.remove();
        }
      }
      cancelWhenCommitted(animations, snapshotSeq);
    },

    spawnSeatClose: (playerId, timeScale, snapshotSeq, departing = [playerId]) => {
      // Every seat leaving in this step, this one included.
      const seats = departing.includes(playerId) ? departing : [playerId, ...departing];
      // A split seat's pane holds the header, hand and zone rail besides the
      // board; closing the pane closes the whole seat. The other layouts show
      // the board area itself.
      const pane = seatPane(playerId);
      const board = pane ?? playerBoardElement(playerId);
      const plate = document.querySelector<HTMLElement>(`[data-player-hud="${playerId}"]`);
      // The cards lifted are the surfaces actually rendered: a collapsed pile
      // of identical tokens is one element, so it lifts once and the step
      // waits for one lift, not one per object.
      const cards = seatCards(playerId);
      const timing = seatCloseTiming(timeScale, cards.length);
      // The neighbours reflow once the last card of any departing seat has
      // lifted, so a team's seats narrow together.
      const groupTiming = seatCloseTiming(
        timeScale,
        Math.max(...seats.map((seat) => seatCards(seat).length)),
      );
      const animations: Animation[] = [];
      // How long the motion that really started runs, from now.
      let runningMs = 0;
      const started = (animation: Animation, endMs: number) => {
        animations.push(animation);
        runningMs = Math.max(runningMs, endMs);
      };

      if (board && typeof board.animate === "function") {
        started(
          board.animate(
            [
              { filter: "grayscale(0) brightness(1)", opacity: "1" },
              { filter: "grayscale(1) brightness(.55)", opacity: ".4" },
            ],
            { duration: timing.dimMs, easing: "ease-out", fill: "forwards" },
          ),
          timing.dimMs,
        );
      }
      cards.forEach((card, index) => {
        if (typeof card.animate !== "function") return;
        const delay = timing.liftDelaysMs[index] ?? 0;
        const lift = viewportVector(card, 0, -SEAT_LIFT_PX);
        started(
          card.animate(
            [
              { opacity: "1", translate: "0 0" },
              { opacity: "0", translate: `${lift.x}px ${lift.y}px` },
            ],
            {
              duration: timing.liftMs,
              delay,
              easing: "ease-out",
              fill: "forwards",
            },
          ),
          delay + timing.liftMs,
        );
      });

      // Split panes are seats in one grid: every departing column narrows to
      // the Out marker's width while the others share the freed room, as the
      // commit will lay them out. The grid animates once, to the template for
      // the whole departing set, so one leaving seat never widens another;
      // the first departing pane in that grid owns the animation.
      const grid = pane?.parentElement;
      if (pane && grid && typeof grid.animate === "function") {
        const panes = seats
          .map(seatPane)
          .filter((candidate): candidate is HTMLElement => candidate?.parentElement === grid);
        if (panes[0] === pane) {
          const columns = window
            .getComputedStyle(grid)
            .gridTemplateColumns.split(" ")
            .map((value) => parseFloat(value));
          const leaving = new Set(panes.map((leaver) => Array.from(grid.children).indexOf(leaver)));
          const marker = 3.25 * parseFloat(window.getComputedStyle(document.documentElement).fontSize || "16");
          const open = columns.filter(
            (width, index) => !leaving.has(index) && width > marker + 1,
          );
          if (columns.every(Number.isFinite) && !leaving.has(-1) && open.length > 0) {
            const freed = [...leaving].reduce(
              (sum, index) => sum + Math.max(0, columns[index]! - marker),
              0,
            );
            const share = freed / open.length;
            const next = columns.map((width, index) =>
              leaving.has(index) ? marker : width > marker + 1 ? width + share : width,
            );
            const template = (widths: number[]) => widths.map((width) => `${width}px`).join(" ");
            started(
              grid.animate(
                [
                  { gridTemplateColumns: template(columns) },
                  { gridTemplateColumns: template(next) },
                ],
                {
                  duration: groupTiming.reflowMs,
                  delay: groupTiming.reflowDelayMs,
                  easing: MOMENT_EASE_OUT,
                  fill: "forwards",
                },
              ),
              groupTiming.reflowDelayMs + groupTiming.reflowMs,
            );
          }
        }
      }

      // The multiplayer opponent tab is the seat that narrows to its Out
      // marker; the tab's own flex row reflows its neighbours for free. A
      // 1v1 plate or the local player's HUD is not a seat in a strip, so it
      // only dims with the board.
      if (plate && typeof plate.animate === "function") {
        if (plate.tagName === "BUTTON") {
          const computed = window.getComputedStyle(plate);
          started(
            plate.animate(
              [
                { filter: "grayscale(0) brightness(1)", opacity: "1" },
                { filter: "grayscale(1) brightness(.55)", opacity: ".4" },
              ],
              { duration: timing.dimMs, easing: "ease-out", fill: "forwards" },
            ),
            timing.dimMs,
          );
          started(
            plate.animate(
              [
                {
                  flexGrow: computed.flexGrow || "1",
                  flexBasis: computed.flexBasis || "0px",
                  maxWidth: computed.maxWidth || "16rem",
                  minWidth: computed.minWidth || "5.5rem",
                },
                {
                  flexGrow: "0",
                  flexBasis: SEAT_OUT_MARKER_WIDTH,
                  maxWidth: SEAT_OUT_MARKER_WIDTH,
                  minWidth: SEAT_OUT_MARKER_WIDTH,
                },
              ],
              {
                duration: groupTiming.reflowMs,
                delay: groupTiming.reflowDelayMs,
                easing: MOMENT_EASE_OUT,
                fill: "forwards",
              },
            ),
            groupTiming.reflowDelayMs + groupTiming.reflowMs,
          );
        } else {
          started(
            plate.animate(
              [
                { filter: "grayscale(0) brightness(1)" },
                { filter: "grayscale(1) brightness(.55)" },
              ],
              { duration: timing.dimMs, easing: "ease-out", fill: "forwards" },
            ),
            timing.dimMs,
          );
        }
      }
      cancelWhenCommitted(animations, snapshotSeq);
      return runningMs;
    },

    spawnLibraryRiffle: (playerId, timeScale, mode) => {
      const state = useGameStore.getState().gameState;
      const seat = resolvePileSeat(state, "library", playerId);
      const pile = document.querySelector<HTMLElement>(`[data-library-pile="${seat}"]`);
      // An off-screen seat has no pile surface; its plate is the one place
      // that can carry the same beat without showing any card.
      const target = pile ?? document.querySelector<HTMLElement>(`[data-player-hud="${playerId}"]`);
      if (!target || typeof target.animate !== "function") return;

      // Classic keeps the same beat with one quiet opacity dip instead of the
      // New style's split; so does an off-screen plate. Reduced motion never
      // reaches here.
      if (mode === "fade" || pile === null) {
        target.animate(
          [
            { opacity: "1" },
            { opacity: ".72", offset: 0.45 },
            { opacity: "1" },
          ],
          { duration: shuffleRiffleTiming(timeScale).durationMs, easing: "ease-in-out" },
        );
        return;
      }

      const timing = shuffleRiffleTiming(timeScale);
      // Only the pile's visible leaves move; the count badge and anything the
      // pile shell adds stay put. The faces never change and no card leaves
      // its slot, so the split cannot hint at the new order.
      const leaves = Array.from(pile.children).slice(0, timing.delaysMs.length);
      leaves.forEach((leaf, index) => {
        if (typeof (leaf as HTMLElement).animate !== "function") return;
        const offset = shuffleRiffleOffset(index);
        (leaf as HTMLElement).animate(
          [
            { translate: "0 0", rotate: "0deg" },
            { translate: `${offset.x}px 0`, rotate: `${offset.rotate}deg`, offset: 0.45 },
            { translate: "0 0", rotate: "0deg" },
          ],
          {
            duration: timing.durationMs,
            delay: timing.delaysMs[index] ?? 0,
            easing: MOMENT_EASE_OUT,
            fill: "none",
          },
        );
      });
    },

    spawnMeldForge: (forge: MeldForgeRequest) => {
      const id = ++meldForgeIdCounter;
      deps.setMeldForges((previous) => [...previous, { id, ...forge }]);
    },

    queuePendingDeath: (request: PendingDeathRequest) => {
      deps.addPendingDeath({
        id: ++shatterIdCounter,
        ...request,
      });
    },

    showVignette: (damageAmount) => deps.setVignette({ damageAmount }),
    clearVignette: () => deps.setVignette(null),

    /** A damage hit landing: its sound, number and shake, and for a player the
     *  vignette. The presenter adds its own particles. */
    landDamageHit: (position, amount, target, still, pace, combat = false) => {
      audioManager.playSfx("DamageDealt");
      const id = ++floatIdCounter;
      const isPlayerTarget = "Player" in target;
      const travelling = combat && !isPlayerTarget ? travellingCard(target.Object) : undefined;
      const surface = travelling?.element ?? (isPlayerTarget
        ? document.querySelector<HTMLElement>(`[data-player-hud="${target.Player}"]`)
        : findCardElement(target.Object));
      // The surface's own turned box, not its upright bounds: the ring has to
      // go around a tapped or turned card.
      const pose = travelling ?? (surface ? measureSurface(surface, { left: 0, top: 0 } as DOMRectReadOnly).pose : null);
      const { nudge, shakeMs } = damageTier(amount);
      const translate = (x: number, y: number) => {
        const local = surface ? viewportVector(surface, x, y) : { x, y };
        return `${local.x}px ${local.y === 0 ? "0" : `${local.y}px`}`;
      };
      if (!still && !combat) surface?.animate?.([
        { translate: "0" }, { translate: translate(-nudge, 0) }, { translate: translate(nudge, 2) },
        { translate: translate(-nudge / 2, 0) }, { translate: "0" },
      ], { duration: shakeMs * pace });
      deps.setFloats((prev) => [
        ...prev,
        { id, value: -amount, position: pose && pose.w > 0 && pose.h > 0 ? { x: pose.x, y: pose.y } : position, color: "#fb7185", pace, damage: { width: pose?.w || 64, height: pose?.h || 88, angleDeg: pose?.angleDeg ?? 0, still } },
      ]);

      if (isPlayerTarget && !still && amount >= 7) {
        deps.setVignette({ damageAmount: amount });
        setTimeout(() => deps.setVignette(null), 500 * pace);
      }
    },

    particles,
    screenShake,

    objectRect,
    snapshotRect: (objectId) => currentSnapshot.get(objectId),
    registryRect: (objectId) => deps.getPosition(objectId),
    objectPosition,
    playerHudPosition,
    damageTargetPosition: (target, combat = false) => {
      if ("Player" in target) return playerHudPosition(target.Player);
      if (combat) {
        const moving = travellingCard(target.Object);
        if (moving) return { x: moving.x, y: moving.y };
        const surface = findCardElement(target.Object);
        if (surface) {
          const rect = surface.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        }
        const controller = useGameStore.getState().gameState?.objects[target.Object]?.controller
          ?? useAnimationStore.getState().animationNewState?.objects[target.Object]?.controller;
        if (controller !== undefined) return playerHudPosition(controller);
      }
      return objectPosition(target.Object) ?? { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    },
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
