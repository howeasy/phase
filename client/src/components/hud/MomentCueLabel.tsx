import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import {
  BIG_CUE_MS, BIG_EMBLEM_MS, REDUCED_FADE_MS, cancelCuePhase, deferredMomentBadge, finishCuePhase, foldCueInPlace,
  markCueArrived, reportCuePocket, reservedMomentCueId, useMomentCues, useStillMomentMotion, type MomentCue,
} from "../../animation/momentCues.ts";
import { MOMENTS, type Moment } from "../../animation/momentTable.ts";
import { GAME_Z_LAYER } from "../../constants/ui.ts";
import { useCueAnimation } from "../../hooks/useCueAnimation.ts";
import { loadedDesignationArt } from "../../hooks/useDesignationTokenArt.ts";
import { useEachFrame } from "../../hooks/useEachFrame.ts";
import { useIsPhoneScreen } from "../../hooks/useIsPhoneScreen.ts";
import { useCanActForWaitingState } from "../../hooks/usePlayerId.ts";
import { useSeatColor } from "../../hooks/useSeatColor.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { isClickThroughDialog } from "../../viewmodel/dialogPrompts.ts";
import {
  BIG_GAP_PX, boardControlsClear, momentFoldTarget, momentFoldTargetStillAt, momentKeepsOut, momentRestAnchor, momentSpot, momentTableKeepsOut,
  onBoard, placeBigMoment, placePhoneSeatMoment, pocketStillClear,
  type BigPlacement, type MomentFoldTarget, restTargets,
} from "./momentPlacement.ts";
import { useMomentPhaseBarOwned, useMomentPhaseBarSettled } from "./momentPhaseBar.ts";

export function emblemStyle(size: number | undefined) {
  return { width: size, height: size, fontSize: size === undefined ? 24 : Math.round(size / 2), lineHeight: 1 };
}

/** A moment's art as a plain circle, filling its positioned parent. What it opens with stays: a
 *  picture that is not loaded by then leaves the glyph, never a swap in the middle of the moment. */
export function MomentArt({ moment }: { moment: Moment }) {
  const { art } = MOMENTS[moment];
  const [picture] = useState(() => loadedDesignationArt(art.token));
  return picture
    ? <img src={picture} alt="" aria-hidden draggable={false} className="absolute inset-0 h-full w-full rounded-full object-cover" />
    : <span>{art.glyph}</span>;
}

/** The page-wide overlay owns the big emblem across changes of HUD layout. */
export function SeatMomentLabel({ cue }: { cue: MomentCue }) {
  if (cue.phase !== "travel" && cue.phase !== "label" && cue.phase !== "fold") return null;
  return <BigMoment key={cue.id} cue={cue} />;
}

const EASE_SOFT = "cubic-bezier(.22,1,.36,1)";
const EASE_APPEAR = "cubic-bezier(.42,0,.58,1)";
const EASE_GLIDE = "cubic-bezier(.4,0,.2,1)";
const GROW_FROM = 0.86;
const GROW_FRAMES: Keyframe[] = [
  { opacity: 0, transform: `scale(${GROW_FROM})` },
  { opacity: 1, transform: "scale(1)" },
];
const REDUCED_IN: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }];
const REDUCED_OUT: Keyframe[] = [{ opacity: 1 }, { opacity: 0 }];
const INTERRUPT: Keyframe[] = [{ opacity: 0 }];

function interrupt(id: number) {
  useMomentCues.setState(({ cues }) => ({
    cues: cues.map((item) => item.id === id ? { ...item, badgeOnly: true } : item),
  }));
}

/**
 * The big emblem at a player's plate: grows in, stands
 * still, then glides in one straight line into the badge's spot while its words
 * fade. A moment whose holder loses the designation fades out in place. It
 * is drawn once, below prompts and dialogs.
 */
function BigMoment({ cue }: { cue: MomentCue }) {
  const { t } = useTranslation("game");
  const spec = MOMENTS[cue.moment];
  const { id, slot, moment, phase } = cue;
  const phone = useIsPhoneScreen();
  const reduced = useStillMomentMotion();
  const phaseBarOwned = useMomentPhaseBarOwned(slot);
  const phaseBarSettled = useMomentPhaseBarSettled(slot, id);
  const barDeferred = useMomentCues((state) => phaseBarOwned && deferredMomentBadge(state, slot) === moment);
  const barReserved = useMomentCues((state) => reservedMomentCueId(state, slot) === id);
  const seatColor = useSeatColor(slot);
  const holds = useGameStore((state) => {
    const game = state.gameState;
    return game !== null && spec.holder(game) === slot;
  });
  const outerRef = useRef<HTMLDivElement>(null);
  const emblemRef = useRef<HTMLSpanElement>(null);
  const wordRef = useRef<HTMLSpanElement>(null);
  const labelReduced = useRef<boolean | null>(null);
  const [place, setPlace] = useState<(BigPlacement & { wordWidth: number }) | null>(null);
  const held = useRef<(() => boolean) | null>(null);
  const wordGone = useRef(false);
  const folding = phase === "fold";
  const reducedFold = folding && (cue.reducedFold ?? reduced);
  const stationaryChecked = useRef(false);
  const [glide, setGlide] = useState<{ frames: Keyframe[]; target: MomentFoldTarget } | null>(null);
  const [fade, setFade] = useState<{ duration: number; endDelay?: number; flashBadge?: true } | null>(null);
  const fadeWholeEmblem = reducedFold && !glide && !fade;
  const reducedAppearance = labelReduced.current ?? reduced;
  const travelled = !!cue.from && !reducedAppearance;

  const canAct = useCanActForWaitingState();
  const choosing = useGameStore(({ waitingFor, gameState }) => waitingFor?.type === "DeclareAttackers"
    || waitingFor?.type === "DeclareBlockers" || isClickThroughDialog(waitingFor, gameState?.objects));
  useLayoutEffect(() => {
    if (!canAct || !choosing || cue.badgeOnly) return;
    if (cue.arrived) return finishCuePhase(id, phase);
    if (!place) return reportCuePocket(id, phase, false);
    // Latch the handoff even if the player answers before the fade ends. CueFlight owns travel.
    interrupt(id);
  }, [canAct, choosing, cue.badgeOnly, cue.arrived, place, id, phase]);

  useLayoutEffect(() => () => { restTargets.delete(id); }, [id]);
  useEachFrame(() => {
    if (cue.badgeOnly || cue.arrived || (folding && !place)) return;
    if (glide) {
      if (holds && !fade && !reducedFold && !momentFoldTargetStillAt(glide.target)) {
        flushSync(() => finishCuePhase(id, "fold"));
        return;
      }
      // Only the fading word still occupies the pocket; the emblem has left it.
      const word = wordRef.current;
      if (!wordGone.current && place?.showName && word && !boardControlsClear(word.getBoundingClientRect(), phone)) {
        flushSync(() => interrupt(id));
      }
      return;
    }
    // CueFlight checks the same fixed pocket on arrival. Never chase a moving plate.
    if (place) {
      if (phase !== "travel" && !held.current?.()) flushSync(() => interrupt(id));
      return;
    }
    const flashBadge = () => flushSync(() => reportCuePocket(id, phase, false));
    const host = momentRestAnchor(slot, phone);
    const anchor = host?.box;
    const spot = momentSpot(slot, moment);
    const word = wordRef.current;
    if (!host || !anchor || anchor.width <= 0 || anchor.height <= 0 || !spot || !word) {
      flashBadge();
      return;
    }
    // Measure the intrinsic word once, before animation. Placement adds the emblem and gap
    // to these dimensions and positions their shared flex box.
    const wordBox = word.getBoundingClientRect();
    if (wordBox.width <= 0 || wordBox.height <= 0) {
      flashBadge();
      return;
    }
    const name = { width: wordBox.width, height: wordBox.height };
    const next = phone ? placePhoneSeatMoment(anchor, name, host.side, slot)
      : placeBigMoment(spot, anchor, name, momentKeepsOut(), momentTableKeepsOut(), host.side);
    if (!next || !onBoard(next)) {
      flashBadge();
      return;
    }
    // Live panels intercept hits above the grid; an exiting stack is already inert.
    const hit = document.elementFromPoint?.(next.left + next.originX, next.top + next.originY);
    if (hit && !hit.closest("[data-board-grid]")) return flashBadge();
    const valid = () => pocketStillClear(next, slot, phone, host);
    if (!valid()) return flashBadge();
    held.current = valid;
    const rest = { x: next.left + next.originX, y: next.top + next.originY, size: next.size };
    restTargets.set(id, { spot: rest, canLand: () => onBoard(next) && valid() });
    // The first measured pocket tells us if the badge will ever receive a glide. A traveling cue
    // decides only once its label is authorized: travel measures the flight's destination, not
    // the settled board a fold will use.
    // A bar-deferred slot is deliberately unlaid during the label: it is not a
    // blocked route. The fold measures its actual DOM target once layout is ready.
    const stationary = phase === "label" && !cue.foldInPlace && !reduced && !barDeferred
      && !momentFoldTarget(slot, moment, rest, phone);
    if (phase === "label") stationaryChecked.current = true;
    flushSync(() => {
      if (stationary) foldCueInPlace(id);
      setPlace({ ...next, wordWidth: name.width });
    });
  });

  useLayoutEffect(() => {
    if (cue.running && phase === "label" && place) {
      labelReduced.current ??= reduced;
      reportCuePocket(id, "label", true);
      if (!stationaryChecked.current) {
        stationaryChecked.current = true;
        const rest = { x: place.left + place.originX, y: place.top + place.originY, size: place.size };
        if (!cue.foldInPlace && !reduced && !barDeferred && !momentFoldTarget(slot, moment, rest, phone)) foldCueInPlace(id);
      }
    }
  }, [place, phase, id, cue.running, reduced, cue.foldInPlace, barDeferred, slot, moment, phone]);

  const visible = cue.running && place !== null && phase !== "travel";
  const labelling = phase === "label";
  const finishLabel = () => { if (!cue.badgeOnly) finishCuePhase(id, "label"); };
  const finishFold = () => { if (!cue.badgeOnly) finishCuePhase(id, "fold"); };
  const cancel = () => cancelCuePhase(id, phase);
  // Both subscribers commit before the browser can paint the completed animation.
  const arrival = { tail: BIG_EMBLEM_MS.tail, notify: () => flushSync(() => markCueArrived(id)) };
  const appearMs = reducedAppearance ? REDUCED_FADE_MS : BIG_EMBLEM_MS.appear;
  const outerAnimation = useCueAnimation(outerRef, visible ? (fadeWholeEmblem ? REDUCED_OUT
    : labelling && !travelled ? (reducedAppearance ? REDUCED_IN : GROW_FRAMES) : null) : null, {
    paused: cue.badgeOnly,
    duration: fadeWholeEmblem ? REDUCED_FADE_MS : appearMs,
    easing: fadeWholeEmblem ? "ease-in" : EASE_APPEAR,
    endDelay: labelling ? BIG_CUE_MS.label - appearMs : 0,
    onFinish: fadeWholeEmblem ? finishFold : labelling && !travelled ? finishLabel : undefined,
    onCancel: cancel,
    arrival: fadeWholeEmblem ? arrival : undefined,
  });
  // Start at the current opacity, even partway through the entrance.
  useCueAnimation(outerRef, visible && cue.badgeOnly ? INTERRUPT : null, {
    duration: REDUCED_FADE_MS, easing: EASE_SOFT,
    onFinish: () => reportCuePocket(id, phase, false),
    onCancel: cancel,
  });
  const wordAnimation = useCueAnimation(wordRef, visible && !fadeWholeEmblem ? (folding ? REDUCED_OUT : travelled ? GROW_FRAMES : null) : null, {
    paused: cue.badgeOnly,
    duration: folding ? BIG_EMBLEM_MS.wordFade : BIG_EMBLEM_MS.appear,
    easing: folding ? "linear" : EASE_APPEAR,
    endDelay: labelling ? BIG_EMBLEM_MS.hold : 0,
    onFinish: folding ? () => { wordGone.current = true; } : labelling && travelled ? finishLabel : undefined,
    onCancel: cancel,
  });
  useLayoutEffect(() => {
    if (cue.badgeOnly || !labelling || !reduced || reducedAppearance) return;
    // Drop scale in place: the existing animation still owns elapsed time and the hold.
    const entrance = travelled ? wordAnimation : outerAnimation;
    (entrance.current?.effect as KeyframeEffect | null)?.setKeyframes(REDUCED_IN);
  }, [cue.badgeOnly, labelling, reduced, reducedAppearance, travelled, wordAnimation, outerAnimation]);
  const glideAnimation = useCueAnimation(emblemRef, glide?.frames ?? null, {
    duration: BIG_EMBLEM_MS.glide, easing: EASE_GLIDE,
    // Freeze the current transform while a replacement opacity effect finishes.
    paused: fade !== null || cue.badgeOnly,
    onFinish: finishFold,
    onCancel: cancel,
    arrival: {
      ...arrival,
      // Layout may move after the last animation frame but before WAAPI finishes.
      notify: () => {
        if (glide && !momentFoldTargetStillAt(glide.target)) flushSync(finishFold);
        else arrival.notify();
      },
    },
  });
  useCueAnimation(emblemRef, fade ? REDUCED_OUT : null, {
    paused: cue.badgeOnly,
    duration: fade?.duration ?? REDUCED_FADE_MS, endDelay: fade?.endDelay, easing: EASE_SOFT,
    onFinish: fade?.flashBadge ? () => reportCuePocket(id, "fold", false) : finishFold,
    onCancel: cancel,
    arrival: fade?.flashBadge ? undefined : arrival,
  });

  useLayoutEffect(() => {
    if (!folding || !place || fade || cue.arrived || cue.badgeOnly) return;
    if (reducedFold) {
      if (glide) setFade({ duration: REDUCED_FADE_MS });
      return;
    }
    if (holds && glide) return;
    if (!holds) {
      const left = Math.max(0, BIG_EMBLEM_MS.glide - Number(glideAnimation.current?.currentTime ?? 0));
      const duration = Math.min(REDUCED_FADE_MS, left);
      setFade({ duration, endDelay: left - duration });
      return;
    }
    // The local phase bar admits the badge at the first fold paint and publishes
    // its settled layout. Lock the measured DOM target once, never before.
    if (phaseBarOwned && barReserved && !cue.foldInPlace && phaseBarSettled === 0) return;
    const rest = { x: place.left + place.originX, y: place.top + place.originY, size: place.size };
    const target = cue.foldInPlace ? null : momentFoldTarget(slot, moment, rest, phone);
    if (!target) {
      if (!cue.foldInPlace) foldCueInPlace(id);
      setFade({ duration: REDUCED_FADE_MS, flashBadge: true });
      return;
    }
    const { spot } = target;
    setGlide({
      target,
      frames: [
        { transform: "translate(0px, 0px) scale(1)" },
        { transform: `translate(${spot.x - rest.x}px, ${spot.y - rest.y}px) scale(${spot.size / place.size})` },
      ],
    });
  }, [folding, reducedFold, place, fade, cue.arrived, cue.badgeOnly, cue.foldInPlace, holds, glide, glideAnimation, id, slot, moment, phone, phaseBarOwned, barReserved, phaseBarSettled]);

  return (
        <div
          ref={outerRef}
          aria-hidden
          data-moment-overlay=""
          data-moment-cue={visible ? moment : undefined}
          data-moment-phase={phase}
          data-form={visible ? "big" : undefined}
          className={`pointer-events-none fixed ${cue.badgeOnly ? "z-0" : GAME_Z_LAYER.momentCue} flex items-center text-left normal-case tracking-normal select-none`}
          style={{
            translate: "var(--undo-board-shake, none)",
            left: place?.left ?? 0,
            top: place?.top ?? 0,
            width: place?.width,
            height: place?.height,
            gap: BIG_GAP_PX,
            alignItems: "center",
            flexDirection: place?.stacked ? "column" : place?.nameOnLeft ? "row-reverse" : "row",
            visibility: visible && !(reducedFold && cue.arrived) ? undefined : "hidden",
            transformOrigin: place ? `${place.originX}px ${place.originY}px` : undefined,
          }}
        >
          <span
            ref={emblemRef}
            data-moment-emblem=""
            className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#0b1120]"
            style={{
              ...emblemStyle(place?.size),
              visibility: cue.arrived ? "hidden" : undefined,
            }}
          >
            <MomentArt moment={moment} />
          </span>
          <span
            ref={wordRef}
            data-moment-word=""
            className="w-max shrink-0 truncate rounded-[10px] border bg-[#0b1120] px-2.5 py-1.5 text-[14px] font-bold leading-none text-slate-50"
            style={{ width: place?.wordWidth, borderColor: seatColor, display: place && !place.showName ? "none" : undefined }}
          >
            {t(spec.word)}
          </span>
        </div>
  );
}
