import { useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import {
  BIG_EMBLEM_MS, BIG_PLACE_LIMIT_MS, REDUCED_FADE_MS, cuePhaseLeftMs, placeCueLabel, skipCueLabel, skipCueTravel,
  type MomentCue,
} from "../../animation/momentCues.ts";
import { MOMENTS, type Moment } from "../../animation/momentTable.ts";
import { useCueAnimation } from "../../hooks/useCueAnimation.ts";
import { isArtLoaded, useDesignationTokenArt } from "../../hooks/useDesignationTokenArt.ts";
import { samePlace, useEachFrame } from "../../hooks/useEachFrame.ts";
import { useIsPhoneScreen } from "../../hooks/useIsPhoneScreen.ts";
import { useMediaQuery } from "../../hooks/useMediaQuery.ts";
import { useSeatColor } from "../../hooks/useSeatColor.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import {
  BIG_GAP_PX, momentKeepsOut, momentPlate, momentSpot, momentStackIsLeaving, momentTableKeepsOut,
  placeBigMoment, type BigPlacement, type MomentSpot, restTargets,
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
const WORD_IN: Keyframe[] = [
  { opacity: 0, transform: `scale(${GROW_FROM})` },
  { opacity: 1, transform: "scale(1)" },
];
const WORD_OUT: Keyframe[] = [{ opacity: 1 }, { opacity: 0 }];
const EMBLEM_OUT: Keyframe[] = [{ opacity: 1 }, { opacity: 0 }];
/** Consecutive unchanged plate frames before placement is frozen. */
export const BIG_STABLE_FRAMES = 3;
/** Leave time to place and arm the cue even if the stack is slow to exit. */
const STACK_EXIT_PLACEMENT_RESERVE_MS = 150;

const sameRect = (a: DOMRect, b: DOMRect) =>
  Math.abs(a.left - b.left) <= 0.5 && Math.abs(a.top - b.top) <= 0.5
  && Math.abs(a.width - b.width) <= 0.5 && Math.abs(a.height - b.height) <= 0.5;

/**
 * The big emblem at a player's plate or the table's badge: grows in, stands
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
  const [place, setPlace] = useState<BigPlacement | null>(null);
  const failed = useRef(false);
  const placementStarted = useRef<number | null>(null);
  const stable = useRef<{ plate: HTMLElement; rect: DOMRect; count: number } | null>(null);
  const armed = useRef(false);
  const folding = phase === "fold";
  const reducedFold = folding && (cue.reducedFold ?? reduced);
  const [glide, setGlide] = useState<{ frames: Keyframe[]; target: MomentSpot; reducedAtStart: boolean } | null>(null);
  const fadeWholeEmblem = reducedFold && !glide;
  const reducedAppearance = glide?.reducedAtStart ?? reduced;
  const travelled = !!cue.from && !reducedAppearance;
  const [fadeMs, setFadeMs] = useState<number | null>(null);
  const [badgeMovedDuringGlide, setBadgeMovedDuringGlide] = useState(false);

  useLayoutEffect(() => () => { restTargets.delete(id); }, [id]);
  useLayoutEffect(() => { placementStarted.current = null; }, [phase]);

  useEachFrame(() => {
    if (place || failed.current) return;
    const now = performance.now();
    placementStarted.current ??= now;
    if (now - placementStarted.current >= BIG_PLACE_LIMIT_MS) {
      if (phone && phase === "travel") {
        skipCueTravel(id);
      } else {
        failed.current = true;
        skipCueLabel(id);
      }
      return;
    }
    const host = momentPlate(slot, moment);
    if (!host) {
      stable.current = null;
      return;
    }
    const plate = host.getBoundingClientRect();
    const previous = stable.current;
    const count = previous?.plate === host && sameRect(previous.rect, plate) ? previous.count + 1 : 1;
    stable.current = { plate: host, rect: plate, count };
    if (count < BIG_STABLE_FRAMES) return;
    const spot = momentSpot(slot, moment);
    const word = wordRef.current;
    if (!spot || !word) return;
    const wordBox = word.getBoundingClientRect();
    if (wordBox.width <= 0 || wordBox.height <= 0) return;
    const name = { width: wordBox.width, height: wordBox.height };
    const waitForStack = phone && (phase === "travel" || (phase === "label"
      && (cuePhaseLeftMs(id) ?? BIG_PLACE_LIMIT_MS - (now - placementStarted.current)) > STACK_EXIT_PLACEMENT_RESERVE_MS))
      && momentStackIsLeaving();
    // Try the adjacent pocket while the stack is still drawn. If it is blocked,
    // give the departing panel a chance to clear it before freezing the flight target or label.
    const next = placeBigMoment(spot, plate, name, momentKeepsOut(phone), momentTableKeepsOut(phone), phone, waitForStack);
    if (!next) return;
    restTargets.set(id, { x: next.left + next.originX, y: next.top + next.originY, size: next.size });
    flushSync(() => setPlace(next));
  });

  useLayoutEffect(() => {
    if (!place || phase !== "label" || armed.current) return;
    armed.current = true;
    placeCueLabel(id);
  }, [place, phase, id]);

  useLayoutEffect(() => {
    if (!folding || !place || fadeMs !== null) return;
    if (reducedFold) {
      if (glide) setFadeMs(REDUCED_FADE_MS);
      return;
    }
    if (holds && glide) return;
    const spot = spec.home && holds ? momentSpot(slot, moment) : null;
    if (spot === null) {
      setFadeMs(Math.min(REDUCED_FADE_MS, cuePhaseLeftMs(id) ?? REDUCED_FADE_MS));
      return;
    }
    const dx = spot.x - (place.left + place.originX);
    const dy = spot.y - (place.top + place.originY);
    setGlide({
      target: spot,
      reducedAtStart: reduced,
      frames: [
        { transform: "translate(0px, 0px) scale(1)" },
        { transform: `translate(${dx}px, ${dy}px) scale(${spot.size / place.size})` },
      ],
    });
  }, [folding, reducedFold, place, fadeMs, holds, glide, slot, moment, id, spec, reduced]);

  useLayoutEffect(() => {
    // If the plate moved during the glide, hand off without leaving a second symbol at the old endpoint.
    if (cue.arrived && holds && glide && !samePlace(glide.target, momentSpot(slot, moment))) setBadgeMovedDuringGlide(true);
  }, [cue.arrived, holds, glide, slot, moment]);

  const visible = place !== null && phase !== "travel";
  const outerFrames = fadeWholeEmblem ? REDUCED_OUT : travelled ? null : reducedAppearance ? REDUCED_IN : GROW_FRAMES;
  const wordFrames = fadeWholeEmblem ? null : folding ? WORD_OUT : travelled ? WORD_IN : null;
  useCueAnimation(outerRef, visible ? outerFrames : null, {
    duration: fadeWholeEmblem || reducedAppearance ? REDUCED_FADE_MS : BIG_EMBLEM_MS.appear,
    easing: fadeWholeEmblem ? "ease-in" : EASE_APPEAR,
  });
  useCueAnimation(wordRef, visible ? wordFrames : null, {
    duration: folding ? BIG_EMBLEM_MS.wordFade : BIG_EMBLEM_MS.appear,
    easing: folding ? "linear" : EASE_APPEAR,
  });
  const glideAnimation = useCueAnimation(emblemRef, glide?.frames ?? null, { duration: BIG_EMBLEM_MS.glide, easing: EASE_GLIDE });
  useLayoutEffect(() => {
    // Keep the glide's current transform applied while a separate opacity animation fades it.
    if (fadeMs !== null) glideAnimation.current?.pause();
  }, [fadeMs, glideAnimation]);
  useCueAnimation(emblemRef, fadeMs !== null ? EMBLEM_OUT : null, {
    duration: fadeMs ?? REDUCED_FADE_MS,
    easing: EASE_SOFT,
  });

  return createPortal(
        <div
          ref={outerRef}
          aria-hidden
          data-moment-cue={visible ? moment : undefined}
          data-form={visible ? "big" : undefined}
          className="pointer-events-none fixed z-[45] flex items-center text-left normal-case tracking-normal select-none"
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
            className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#0b1120] leading-none"
            style={{
              width: place?.size, height: place?.size, fontSize: place ? Math.round(place.size * 0.5) : 24,
              visibility: badgeMovedDuringGlide || (fadeMs !== null && cue.arrived && holds) ? "hidden" : undefined,
            }}
          >
            <MomentArt moment={moment} />
          </span>
          <span
            ref={wordRef}
            data-moment-word=""
            className="rounded-[10px] border bg-[#0b1120] px-2.5 py-1.5 text-[14px] font-bold leading-none whitespace-nowrap text-slate-50"
            style={{ borderColor: slot === "table" ? TABLE_COLOR : seatColor, display: place && !place.showName ? "none" : undefined }}
          >
            {t(spec.word, { level: cue.level })}
          </span>
        </div>,
        document.body,
  );
}
