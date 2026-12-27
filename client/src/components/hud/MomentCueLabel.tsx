import { useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import {
  BIG_CUE_MS, BIG_EMBLEM_MS, REDUCED_FADE_MS, finishCuePhase, markCueArrived, reportCuePocket,
  type MomentCue,
} from "../../animation/momentCues.ts";
import { MOMENTS, type Moment } from "../../animation/momentTable.ts";
import { GAME_Z_LAYER } from "../../constants/ui.ts";
import { useCueAnimation } from "../../hooks/useCueAnimation.ts";
import { isArtLoaded, useDesignationTokenArt } from "../../hooks/useDesignationTokenArt.ts";
import { samePlace, useEachFrame } from "../../hooks/useEachFrame.ts";
import { useIsPhoneScreen } from "../../hooks/useIsPhoneScreen.ts";
import { useMediaQuery } from "../../hooks/useMediaQuery.ts";
import { useSeatColor } from "../../hooks/useSeatColor.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import {
  BIG_GAP_PX, handEnteredMomentPocket, momentKeepsOut, momentPocketOverlaps, momentRestAnchor, momentSpot, momentTableKeepsOut,
  phoneTableMomentBlocked, placeBigMoment, placeClearBigMoment, placePhoneSeatMoment, placeTableMoment, placeTableMomentAtPlate,
  type BigPlacement, type MomentSpot, restTargets,
} from "./momentPlacement.ts";

/** A moment's art as a plain circle, filling its positioned parent. What it opens with stays: a
 *  picture that is not loaded by then leaves the glyph, never a swap in the middle of the moment. */
export function MomentArt({ moment }: { moment: Moment }) {
  const { art } = MOMENTS[moment];
  const src = useDesignationTokenArt(art.token ?? null);
  const [picture] = useState(() => (src && isArtLoaded(src) ? src : null));
  return picture
    ? <img src={picture} alt="" aria-hidden draggable={false} className="absolute inset-0 h-full w-full rounded-full object-cover" />
    : <span>{art.glyph}</span>;
}

/** The page-wide overlay owns the big emblem across changes of HUD layout. */
export function SeatMomentLabel({ cue }: { cue: MomentCue }) {
  if (cue.phase !== "travel" && cue.phase !== "label" && cue.phase !== "fold") return null;
  return <BigMoment key={cue.id} cue={cue} />;
}

/** Day and night belong to no seat, so their word has the night badge's colour. */
const TABLE_COLOR = "#94a3b8";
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
/** Consecutive unchanged plate frames before the cue takes its initial position. */
export const BIG_STABLE_FRAMES = 3;
const sameRect = (a: DOMRect, b: DOMRect) =>
  Math.abs(a.left - b.left) <= 0.5 && Math.abs(a.top - b.top) <= 0.5
  && Math.abs(a.width - b.width) <= 0.5 && Math.abs(a.height - b.height) <= 0.5;

/**
 * The big emblem at a player's plate or the hand strip: grows in, stands
 * still, then glides in one straight line into the badge's spot while its words
 * fade. A moment with no home badge fades out where it stands instead. It is
 * drawn once, on the page's top layer.
 */
function BigMoment({ cue }: { cue: MomentCue }) {
  const { t } = useTranslation("game");
  const spec = MOMENTS[cue.moment];
  const { id, slot, moment, phase } = cue;
  const phone = useIsPhoneScreen();
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const seatColor = useSeatColor(slot === "table" ? null : slot);
  const holds = useGameStore((state) => {
    const game = state.gameState;
    return game ? slot === "table" || spec.holds(game, slot, moment) : false;
  });
  const outerRef = useRef<HTMLDivElement>(null);
  const emblemRef = useRef<HTMLSpanElement>(null);
  const wordRef = useRef<HTMLSpanElement>(null);
  const labelReduced = useRef<boolean | null>(null);
  const [place, setPlace] = useState<BigPlacement | null>(null);
  const [blocked, setBlocked] = useState(false);
  const nameSize = useRef<{ width: number; height: number } | null>(null);
  const fixedOpponentRest = useRef(false);
  const followsPlate = useRef(false);
  const stable = useRef<{ anchor: HTMLElement; rect: DOMRect; count: number } | null>(null);
  const blockedRingGeometry = useRef<string | null>(null);
  const folding = phase === "fold";
  const reducedFold = folding && (cue.reducedFold ?? reduced);
  const [glide, setGlide] = useState<{ frames: Keyframe[]; target: MomentSpot } | null>(null);
  const [fade, setFade] = useState<{ duration: number; endDelay?: number } | null>(null);
  const fadeWholeEmblem = reducedFold && !glide && !fade;
  const reducedAppearance = labelReduced.current ?? reduced;
  const travelled = !!cue.from && !reducedAppearance;
  const [badgeMovedDuringGlide, setBadgeMovedDuringGlide] = useState(false);

  useLayoutEffect(() => () => { restTargets.delete(id); }, [id]);
  useLayoutEffect(() => { stable.current = null; }, [phase]);

  useEachFrame(() => {
    if (folding || fixedOpponentRest.current) return;
    const clearRing = !phone && moment === "ringTemptsYou";
    if (place && !blocked && !phone && !followsPlate.current && !clearRing) {
      // Keep the desktop flight and its handoff on one endpoint.
      if (slot === "table" || phase !== "label" || travelled || !handEnteredMomentPocket(place)) return;
    }
    const blockPocket = () => {
      stable.current = null;
      restTargets.delete(id);
      if (place && !blocked) flushSync(() => setBlocked(true));
    };
    const host = momentRestAnchor(slot, phone);
    const anchor = host?.element.getBoundingClientRect();
    if (!host || !anchor || anchor.width <= 0 || anchor.height <= 0) {
      blockPocket();
      return;
    }
    if (!place || blocked) {
      const previous = stable.current;
      const count = previous?.anchor === host.element && sameRect(previous.rect, anchor) ? previous.count + 1 : 1;
      stable.current = { anchor: host.element, rect: anchor, count };
      if (count < BIG_STABLE_FRAMES) return;
    }
    const ring = clearRing ? { keeps: momentKeepsOut(), table: momentTableKeepsOut(true) } : null;
    if (ring && place && !blocked && !momentPocketOverlaps(place, [anchor, ...ring.keeps, ...ring.table])) return;
    const spot = momentSpot(slot, moment);
    const word = wordRef.current;
    if (!spot || !word) {
      blockPocket();
      return;
    }
    // Measure the intrinsic word once, before animation. Placement adds the emblem and gap
    // to these dimensions and positions their shared flex box.
    const wordBox = nameSize.current ?? word.getBoundingClientRect();
    if (wordBox.width <= 0 || wordBox.height <= 0) return;
    const name = { width: wordBox.width, height: wordBox.height };
    // The search is only needed again when the available space has changed.
    const ringGeometry = ring && JSON.stringify([window.innerWidth, window.innerHeight, spot, name,
      ...[anchor, ...ring.keeps, ...ring.table].map(({ left, top, width, height }) => [left, top, width, height])]);
    if (ringGeometry && ringGeometry === blockedRingGeometry.current) return;
    const phoneOpponent = phone && host.side === "opponent";
    const candidate = host.side === "hand"
      ? (place && !followsPlate.current ? place : placeTableMoment(spot, anchor, name, phone))
      : slot === "table" ? placeTableMomentAtPlate(spot, anchor, name, phone)
      : phone ? placePhoneSeatMoment(anchor, name, host.side, slot)
      : ring ? placeClearBigMoment(spot, anchor, name, ring.keeps, ring.table)
      : placeBigMoment(spot, anchor, name, momentKeepsOut(), momentTableKeepsOut(), host.side);
    const stackBlocked = phone && host.side === "hand" && candidate !== null && phoneTableMomentBlocked(candidate, name);
    const next = stackBlocked ? null : candidate;
    blockedRingGeometry.current = next ? null : ringGeometry;
    if (!next) {
      restTargets.delete(id);
      if (place && !blocked) flushSync(() => setBlocked(true));
      return;
    }
    nameSize.current = name;
    // This also fixes the incoming flight's endpoint before it launches.
    fixedOpponentRest.current = phoneOpponent;
    followsPlate.current = host.side !== "hand" && (phone || slot === "table");
    const settled = place && samePlace(place, next) ? place : next;
    restTargets.set(id, { x: settled.left + settled.originX, y: settled.top + settled.originY, size: settled.size });
    if (settled !== place || blocked) flushSync(() => {
      setPlace(settled);
      setBlocked(false);
    });
  });

  useLayoutEffect(() => {
    if (cue.running && phase === "label" && place) {
      labelReduced.current ??= reduced;
      reportCuePocket(id, "label", !blocked);
    }
  }, [place, blocked, phase, id, cue.running, reduced]);

  useLayoutEffect(() => {
    // If the plate moved during the glide, hand off without leaving a second symbol at the old endpoint.
    if (cue.arrived && holds && glide && !samePlace(glide.target, momentSpot(slot, moment))) setBadgeMovedDuringGlide(true);
  }, [cue.arrived, holds, glide, slot, moment]);

  const visible = cue.running && place !== null && phase !== "travel";
  const labelling = phase === "label";
  const finishLabel = () => finishCuePhase(id, "label");
  const finishFold = () => finishCuePhase(id, "fold");
  const arrival = { tail: BIG_EMBLEM_MS.tail, notify: () => markCueArrived(id) };
  const appearMs = reducedAppearance ? REDUCED_FADE_MS : BIG_EMBLEM_MS.appear;
  useCueAnimation(outerRef, visible ? (fadeWholeEmblem ? REDUCED_OUT
    : labelling && !travelled ? (reducedAppearance ? REDUCED_IN : GROW_FRAMES) : null) : null, {
    duration: fadeWholeEmblem ? REDUCED_FADE_MS : appearMs,
    easing: fadeWholeEmblem ? "ease-in" : EASE_APPEAR,
    paused: labelling && blocked,
    endDelay: labelling ? BIG_CUE_MS.label - appearMs : 0,
    onFinish: fadeWholeEmblem ? finishFold : labelling && !travelled ? finishLabel : undefined,
    arrival: fadeWholeEmblem ? arrival : undefined,
  });
  useCueAnimation(wordRef, visible && !fadeWholeEmblem ? (folding ? REDUCED_OUT : travelled ? GROW_FRAMES : null) : null, {
    duration: folding ? BIG_EMBLEM_MS.wordFade : BIG_EMBLEM_MS.appear,
    easing: folding ? "linear" : EASE_APPEAR,
    paused: labelling && blocked,
    endDelay: labelling ? BIG_EMBLEM_MS.hold : 0,
    onFinish: labelling && travelled ? finishLabel : undefined,
  });
  const glideAnimation = useCueAnimation(emblemRef, glide?.frames ?? null, {
    duration: BIG_EMBLEM_MS.glide, easing: EASE_GLIDE,
    // Freeze the current transform while a replacement opacity effect finishes.
    paused: fade !== null,
    onFinish: finishFold,
    arrival,
  });
  useCueAnimation(emblemRef, fade ? REDUCED_OUT : null, {
    duration: fade?.duration ?? REDUCED_FADE_MS, endDelay: fade?.endDelay, easing: EASE_SOFT,
    onFinish: finishFold,
    arrival,
  });

  useLayoutEffect(() => {
    if (!folding || !place || fade || cue.arrived) return;
    if (reducedFold) {
      if (glide) setFade({ duration: REDUCED_FADE_MS });
      return;
    }
    if (holds && glide) return;
    const spot = spec.home && holds ? momentSpot(slot, moment) : null;
    if (!spot) {
      const left = Math.max(0, BIG_EMBLEM_MS.glide - Number(glideAnimation.current?.currentTime ?? 0));
      const duration = Math.min(REDUCED_FADE_MS, left);
      setFade({ duration, endDelay: left - duration });
      return;
    }
    const dx = spot.x - (place.left + place.originX);
    const dy = spot.y - (place.top + place.originY);
    setGlide({
      target: spot,
      frames: [
        { transform: "translate(0px, 0px) scale(1)" },
        { transform: `translate(${dx}px, ${dy}px) scale(${spot.size / place.size})` },
      ],
    });
  }, [folding, reducedFold, place, fade, cue.arrived, holds, glide, glideAnimation, slot, moment, spec]);

  return createPortal(
        <div
          ref={outerRef}
          aria-hidden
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
            visibility: visible && !blocked && !(reducedFold && cue.arrived) ? undefined : "hidden",
            transformOrigin: place ? `${place.originX}px ${place.originY}px` : undefined,
          }}
        >
          <span
            ref={emblemRef}
            data-moment-emblem=""
            className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#0b1120] leading-none"
            style={{
              width: place?.size, height: place?.size, fontSize: place ? Math.round(place.size * 0.5) : 24,
              visibility: badgeMovedDuringGlide || (fade && cue.arrived && holds) ? "hidden" : undefined,
            }}
          >
            <MomentArt moment={moment} />
          </span>
          <span
            ref={wordRef}
            data-moment-word=""
            className="w-max shrink-0 rounded-[10px] border bg-[#0b1120] px-2.5 py-1.5 text-[14px] font-bold leading-none whitespace-nowrap text-slate-50"
            style={{ borderColor: slot === "table" ? TABLE_COLOR : seatColor, display: place && !place.showName ? "none" : undefined }}
          >
            {t(spec.word, { level: cue.level })}
          </span>
        </div>,
        document.body,
  );
}
