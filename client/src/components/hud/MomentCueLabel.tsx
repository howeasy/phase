import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import {
  BIG_CUE_MS, BIG_EMBLEM_MS, REDUCED_FADE_MS, finishCuePhase, markCueArrived, reportCuePocket,
  useMomentCues, type MomentCue,
} from "../../animation/momentCues.ts";
import { MOMENTS, type Moment } from "../../animation/momentTable.ts";
import { GAME_Z_LAYER } from "../../constants/ui.ts";
import { useCueAnimation } from "../../hooks/useCueAnimation.ts";
import { loadedDesignationArt } from "../../hooks/useDesignationTokenArt.ts";
import { samePlace, useEachFrame } from "../../hooks/useEachFrame.ts";
import { useIsPhoneScreen } from "../../hooks/useIsPhoneScreen.ts";
import { useMediaQuery } from "../../hooks/useMediaQuery.ts";
import { useCanActForWaitingState } from "../../hooks/usePlayerId.ts";
import { useSeatColor } from "../../hooks/useSeatColor.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { isClickThroughDialog } from "../../viewmodel/dialogPrompts.ts";
import {
  BIG_GAP_PX, handEnteredMomentPocket, momentKeepsOut, momentRestAnchor, momentSpot, momentTableKeepsOut,
  momentRouteClears, onBoard, opponentStillOwns, panelEnteredMomentPocket, placeBigMoment, placePhoneSeatMoment,
  pocketCovered, pocketFits,
  type BigPlacement, type MomentSpot, restTargets,
} from "./momentPlacement.ts";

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
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const seatColor = useSeatColor(slot);
  const holds = useGameStore((state) => {
    const game = state.gameState;
    return game !== null && spec.holder(game) === slot;
  });
  const outerRef = useRef<HTMLDivElement>(null);
  const emblemRef = useRef<HTMLSpanElement>(null);
  const wordRef = useRef<HTMLSpanElement>(null);
  const labelReduced = useRef<boolean | null>(null);
  const [place, setPlace] = useState<BigPlacement | null>(null);
  const nameSize = useRef<{ width: number; height: number } | null>(null);
  const held = useRef<{ phone: boolean; opponent: boolean; valid: () => boolean } | null>(null);
  const folding = phase === "fold";
  const reducedFold = folding && (cue.reducedFold ?? reduced);
  const [glide, setGlide] = useState<{ frames: Keyframe[]; target: MomentSpot } | null>(null);
  const [fade, setFade] = useState<{ duration: number; endDelay?: number; flashBadge?: true } | null>(null);
  const fadeWholeEmblem = reducedFold && !glide && !fade;
  const reducedAppearance = labelReduced.current ?? reduced;
  const travelled = !!cue.from && !reducedAppearance;
  const [badgeMovedDuringGlide, setBadgeMovedDuringGlide] = useState(false);

  const canAct = useCanActForWaitingState();
  const choosing = useGameStore(({ waitingFor, gameState }) => waitingFor?.type === "DeclareAttackers"
    || waitingFor?.type === "DeclareBlockers" || isClickThroughDialog(waitingFor, gameState?.objects));
  useLayoutEffect(() => {
    if (!canAct || !choosing || cue.badgeOnly || cue.arrived) return;
    if (!place) return reportCuePocket(id, phase, false);
    // Latch the handoff even if the player answers before the fade ends. CueFlight owns travel.
    useMomentCues.setState(({ cues }) => ({
      cues: cues.map((item) => item.id === id ? { ...item, badgeOnly: true } : item),
    }));
  }, [canAct, choosing, cue.badgeOnly, cue.arrived, place, id, phase]);

  useLayoutEffect(() => () => { restTargets.delete(id); }, [id]);
  useEachFrame(() => {
    if (cue.badgeOnly || (phase !== "travel" && phase !== "label")) return;
    // Once launched, check the original pocket only on arrival.
    if (phase === "travel" && place) return;
    const flashBadge = () => flushSync(() => reportCuePocket(id, phase, false));
    if (place && held.current) {
      const rest = held.current;
      if (phone !== rest.phone || !rest.valid()) {
        flashBadge();
        return;
      }
      if (rest.opponent || (!phone && (travelled || !handEnteredMomentPocket(place)))) return;
    }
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
    const wordBox = nameSize.current ?? word.getBoundingClientRect();
    if (wordBox.width <= 0 || wordBox.height <= 0) {
      flashBadge();
      return;
    }
    const name = { width: wordBox.width, height: wordBox.height };
    const phoneOpponent = phone && host.side === "opponent";
    const next = phone ? placePhoneSeatMoment(anchor, name, host.side, slot)
      : placeBigMoment(spot, anchor, name, momentKeepsOut(), momentTableKeepsOut(), host.side);
    if (!next) {
      flashBadge();
      return;
    }
    if (samePlace(place, next)) return;
    const target = { x: next.left + next.originX, y: next.top + next.originY, size: next.size };
    if (!place && !onBoard(next)) {
      flashBadge();
      return;
    }
    nameSize.current = name;
    const viewWidth = window.innerWidth;
    const viewHeight = window.innerHeight;
    held.current = {
      phone, opponent: phoneOpponent,
      valid: () => {
        if (phone && !phoneOpponent) return true; // The bottom label follows its plate below.
        if (!pocketFits(next) || panelEnteredMomentPocket(next)) return false;
        if (phoneOpponent) return opponentStillOwns(next, slot, host.tab);
        return (viewWidth === window.innerWidth && viewHeight === window.innerHeight)
          || (samePlace(anchor, momentRestAnchor(slot, false)?.box ?? null) && !pocketCovered(next, name, false));
      },
    };
    restTargets.set(id, {
      spot: target,
      canLand: () => onBoard(next) && pocketFits(next)
        && (!phoneOpponent || opponentStillOwns(next, slot, host.tab))
        && samePlace(anchor, momentRestAnchor(slot, phone)?.box ?? null)
        && (phone || momentSpot(slot, moment)?.size === spot.size)
        && !pocketCovered(next, name, phone),
    });
    flushSync(() => setPlace(next));
  });

  useLayoutEffect(() => {
    if (cue.running && phase === "label" && place) {
      labelReduced.current ??= reduced;
      reportCuePocket(id, "label", true);
    }
  }, [place, phase, id, cue.running, reduced]);

  useLayoutEffect(() => {
    // If the plate moved during the glide, hand off without leaving a second symbol at the old endpoint.
    if (cue.arrived && holds && glide && !samePlace(glide.target, momentSpot(slot, moment))) setBadgeMovedDuringGlide(true);
  }, [cue.arrived, holds, glide, slot, moment]);

  const visible = cue.running && place !== null && phase !== "travel";
  const labelling = phase === "label";
  const finishLabel = () => { if (!cue.badgeOnly) finishCuePhase(id, "label"); };
  const finishFold = () => { if (!cue.badgeOnly) finishCuePhase(id, "fold"); };
  const arrival = { tail: BIG_EMBLEM_MS.tail, notify: () => markCueArrived(id) };
  const appearMs = reducedAppearance ? REDUCED_FADE_MS : BIG_EMBLEM_MS.appear;
  const outerAnimation = useCueAnimation(outerRef, visible ? (fadeWholeEmblem ? REDUCED_OUT
    : labelling && !travelled ? (reducedAppearance ? REDUCED_IN : GROW_FRAMES) : null) : null, {
    paused: cue.badgeOnly,
    duration: fadeWholeEmblem ? REDUCED_FADE_MS : appearMs,
    easing: fadeWholeEmblem ? "ease-in" : EASE_APPEAR,
    endDelay: labelling ? BIG_CUE_MS.label - appearMs : 0,
    onFinish: fadeWholeEmblem ? finishFold : labelling && !travelled ? finishLabel : undefined,
    arrival: fadeWholeEmblem ? arrival : undefined,
  });
  // Start at the current opacity, even partway through the entrance.
  useCueAnimation(outerRef, visible && cue.badgeOnly ? INTERRUPT : null, {
    duration: REDUCED_FADE_MS, easing: EASE_SOFT,
    onFinish: () => reportCuePocket(id, phase, false),
  });
  const wordAnimation = useCueAnimation(wordRef, visible && !fadeWholeEmblem ? (folding ? REDUCED_OUT : travelled ? GROW_FRAMES : null) : null, {
    paused: cue.badgeOnly,
    duration: folding ? BIG_EMBLEM_MS.wordFade : BIG_EMBLEM_MS.appear,
    easing: folding ? "linear" : EASE_APPEAR,
    endDelay: labelling ? BIG_EMBLEM_MS.hold : 0,
    onFinish: labelling && travelled ? finishLabel : undefined,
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
    arrival,
  });
  useCueAnimation(emblemRef, fade ? REDUCED_OUT : null, {
    paused: cue.badgeOnly,
    duration: fade?.duration ?? REDUCED_FADE_MS, endDelay: fade?.endDelay, easing: EASE_SOFT,
    onFinish: fade?.flashBadge ? () => reportCuePocket(id, "fold", false) : finishFold,
    arrival: fade?.flashBadge ? undefined : arrival,
  });

  useLayoutEffect(() => {
    if (!folding || !place || fade || cue.arrived || cue.badgeOnly) return;
    if (reducedFold) {
      if (glide) setFade({ duration: REDUCED_FADE_MS });
      return;
    }
    if (holds && glide) return;
    const spot = holds ? momentSpot(slot, moment) : null;
    if (!spot) {
      const left = Math.max(0, BIG_EMBLEM_MS.glide - Number(glideAnimation.current?.currentTime ?? 0));
      const duration = Math.min(REDUCED_FADE_MS, left);
      setFade({ duration, endDelay: left - duration });
      return;
    }
    const rest = { x: place.left + place.originX, y: place.top + place.originY, size: place.size };
    if (!momentRouteClears(spot, rest, slot, phone)) {
      setFade({ duration: REDUCED_FADE_MS, flashBadge: true });
      return;
    }
    const dx = spot.x - rest.x;
    const dy = spot.y - rest.y;
    setGlide({
      target: spot,
      frames: [
        { transform: "translate(0px, 0px) scale(1)" },
        { transform: `translate(${dx}px, ${dy}px) scale(${spot.size / place.size})` },
      ],
    });
  }, [folding, reducedFold, place, fade, cue.arrived, cue.badgeOnly, holds, glide, glideAnimation, slot, moment, phone]);

  return (
        <div
          ref={outerRef}
          aria-hidden
          data-moment-overlay=""
          data-moment-cue={visible ? moment : undefined}
          data-moment-phase={phase}
          data-form={visible ? "big" : undefined}
          className={`pointer-events-none fixed ${GAME_Z_LAYER.momentCue} flex items-center text-left normal-case tracking-normal select-none`}
          style={{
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
              visibility: badgeMovedDuringGlide || (fade && cue.arrived && holds) ? "hidden" : undefined,
            }}
          >
            <MomentArt moment={moment} />
          </span>
          <span
            ref={wordRef}
            data-moment-word=""
            className="w-max shrink-0 rounded-[10px] border bg-[#0b1120] px-2.5 py-1.5 text-[14px] font-bold leading-none whitespace-nowrap text-slate-50"
            style={{ borderColor: seatColor, display: place && !place.showName ? "none" : undefined }}
          >
            {t(spec.word)}
          </span>
        </div>
  );
}
