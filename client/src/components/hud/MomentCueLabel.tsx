import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import type { PlayerId } from "../../adapter/types.ts";
import {
  BIG_EMBLEM_MS, CUE_PHASE_MS, REDUCED_FADE_MS, SEAT_PLACE_LIMIT_MS, cuePhaseLeftMs, placeCueLabel, skipCueLabel, useMomentCue,
  type Moment, type MomentCue, type SeatMoment,
} from "../../animation/momentCues.ts";
import { useCueAnimation } from "../../hooks/useCueAnimation.ts";
import { isArtLoaded, useDesignationTokenArt } from "../../hooks/useDesignationTokenArt.ts";
import { samePlace, useEachFrame } from "../../hooks/useEachFrame.ts";
import { useIsPhoneScreen } from "../../hooks/useIsPhoneScreen.ts";
import { useMediaQuery } from "../../hooks/useMediaQuery.ts";
import { useSeatColor } from "../../hooks/useSeatColor.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import {
  BIG_GAP_PX, momentKeepsOut, momentSpot, momentTableKeepsOut,
  placeAtTableBadge, placeBigMoment, seatPlate, type BigPlacement, type MomentPlacement, type MomentSpot, restTargets,
} from "./momentPlacement.ts";

/** Day and night belong to no seat, so their label has the night badge's colour. */
const TABLE_COLOR = "#94a3b8";

/** Shown until the art has loaded, as on the badges. */
const GLYPH: Record<Moment, string> = { monarch: "👑", initiative: "🛡", cityBlessing: "☀", day: "☀", night: "🌙" };

/** A moment's art as a plain circle, filling its positioned parent. What it opens with stays: a
 *  picture that is not loaded by then leaves the glyph, never a swap in the middle of the moment. */
export function MomentArt({ moment }: { moment: Moment }) {
  const src = useDesignationTokenArt(moment);
  const [picture] = useState(() => (src && isArtLoaded(src) ? src : null));
  return picture
    ? <img src={picture} alt="" aria-hidden draggable={false} className="absolute inset-0 h-full w-full rounded-full object-cover" />
    : <span>{GLYPH[moment]}</span>;
}

// A pill opens out of its art and closes into it. The open end reaches past the
// edges, so its glow is not cut off.
const OPEN_CLIP = "inset(-20px -20px -20px -20px round 36px)";
const PILL_ART_CLIP = {
  left: { closed: "inset(0px calc(100% - 32px) 0px 0px round 16px)", gone: "inset(4px calc(100% - 28px) 4px 4px round 16px)" },
  right: { closed: "inset(0px 0px 0px calc(100% - 32px) round 16px)", gone: "inset(4px 4px 4px calc(100% - 28px) round 16px)" },
};
const pillFrames = ({ closed, gone }: { closed: string; gone: string }) => ({
  open: [{ clipPath: closed, opacity: 1 }, { clipPath: OPEN_CLIP, opacity: 1 }],
  fold: [{ clipPath: OPEN_CLIP, opacity: 1 }, { clipPath: closed, opacity: 1, offset: 0.75 }, { clipPath: gone, opacity: 0 }],
});
const TABLE_FADE = { open: [{ opacity: 0 }, { opacity: 1 }], fold: [{ opacity: 1 }, { opacity: 0 }] };
const TABLE_FRAMES = { left: pillFrames(PILL_ART_CLIP.left), right: pillFrames(PILL_ART_CLIP.right) };
const TABLE_OPEN_MS = 320;
const TABLE_FOLD_MS = CUE_PHASE_MS.fold;
const OPEN_EASING = "cubic-bezier(.22,1,.36,1)";

/** The day/night label inside its badge host. */
export function MomentCueLabel() {
  const cue = useMomentCue("table");
  if (!cue || (cue.phase !== "label" && cue.phase !== "fold")) return null;
  return <CueLabel key={cue.id} cue={cue} />;
}

/** The page-wide overlay owns the seat cue across changes of HUD layout. */
export function SeatMomentLabel({ cue }: { cue: MomentCue }) {
  if (!isSeatCue(cue) || (cue.phase !== "travel" && cue.phase !== "label" && cue.phase !== "fold")) return null;
  return <BigMoment key={cue.id} cue={cue} />;
}

/** The day/night label at the table's badge. It opens out of its art and folds back into it. */
function CueLabel({ cue }: { cue: MomentCue }) {
  const { t } = useTranslation("game");
  const { id, moment, phase } = cue;
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const rootRef = useRef<HTMLSpanElement>(null);
  const bodyRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  /** The words' width at a pill's size, read before anything narrows them. */
  const textPx = useRef<number | null>(null);
  const [placement, setPlacement] = useState<MomentPlacement | null>(null);

  useEachFrame(() => {
    const host = rootRef.current?.parentElement;
    if (!host || !textRef.current) return;
    textPx.current ??= textRef.current.offsetWidth;
    const next = placeAtTableBadge(host, textPx.current);
    if (next === "none") skipCueLabel(id);
    else if (!samePlace(next, placement)) flushSync(() => setPlacement(next));
  });

  const art = placement?.art ?? "right";
  const step = phase === "fold" ? "fold" : "open";
  // Reduced motion switched on while the label opens leaves it standing, instead of fading it in again.
  const [reducedAtStart] = useState(reduced);
  const frames = reduced ? TABLE_FADE : TABLE_FRAMES[art];
  const still = !placement || (step === "open" && reduced !== reducedAtStart);
  useCueAnimation(bodyRef, still ? null : frames[step], {
    duration: reduced ? REDUCED_FADE_MS : step === "open" ? TABLE_OPEN_MS : TABLE_FOLD_MS,
    easing: step === "open" ? OPEN_EASING : "ease-in-out",
  });

  const body = (
    <span
      ref={bodyRef}
      className={`flex w-max items-center gap-[7px] rounded-[16px] border border-(--cue) bg-[#0b1120] text-[14px] font-bold leading-none whitespace-nowrap text-slate-50 shadow-[0_0_18px_-4px_var(--cue)] ${
        art === "left" ? "pl-[3px] pr-[13px]" : "flex-row-reverse justify-between pl-[13px] pr-[3px]"}`}
      style={{ "--cue": TABLE_COLOR, zoom: placement?.zoom, width: placement?.width, height: placement?.height } as CSSProperties}
    >
      <span className="relative flex h-[26px] w-[26px] shrink-0 items-center justify-center overflow-hidden rounded-full">
        <MomentArt moment={moment} />
      </span>
      <span ref={textRef} className="min-w-0 truncate">{t(`badges.${moment}`)}</span>
    </span>
  );
  const marks = { "aria-hidden": true, "data-moment-cue": moment, "data-form": placement ? "pill" : undefined };
  const at = { left: placement?.left ?? 0, top: placement?.top ?? 0, visibility: placement ? undefined : "hidden" as const };
  return (
    <span ref={rootRef} {...marks} className="pointer-events-none absolute z-30 block text-left normal-case tracking-normal" style={at}>
      {body}
    </span>
  );
}

type BigCue = MomentCue & { slot: PlayerId; moment: SeatMoment };

const isSeatCue = (cue: MomentCue): cue is BigCue =>
  cue.slot !== "table" && (cue.moment === "monarch" || cue.moment === "initiative" || cue.moment === "cityBlessing");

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

const sameRect = (a: DOMRect, b: DOMRect) =>
  Math.abs(a.left - b.left) <= 0.5 && Math.abs(a.top - b.top) <= 0.5
  && Math.abs(a.width - b.width) <= 0.5 && Math.abs(a.height - b.height) <= 0.5;

/**
 * The big emblem at a player's plate: grows in, stands still, then glides in one
 * straight line into the badge's spot while its words fade. It is drawn once,
 * on the page's top layer, using whichever plate the seat shows first.
 */
function BigMoment({ cue }: { cue: BigCue }) {
  const { t } = useTranslation("game");
  const { id, slot, moment, phase } = cue;
  const phone = useIsPhoneScreen();
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const seatColor = useSeatColor(slot);
  const holds = useGameStore((state) => {
    const game = state.gameState;
    if (!game) return false;
    if (moment === "monarch") return game.monarch === slot;
    if (moment === "initiative") return game.initiative === slot;
    return (game.city_blessing ?? []).includes(slot);
  });
  const outerRef = useRef<HTMLDivElement>(null);
  const emblemRef = useRef<HTMLSpanElement>(null);
  const wordRef = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<BigPlacement | null>(null);
  const failed = useRef(false);
  const placementStarted = useRef<number | null>(null);
  const stable = useRef<{ plate: HTMLElement; rect: DOMRect; count: number } | null>(null);
  const armed = useRef(false);
  const travelled = !!cue.from && !reduced;
  const folding = phase === "fold";
  const reducedFold = folding && (cue.reducedFold ?? reduced);
  const [glide, setGlide] = useState<{ frames: Keyframe[]; target: MomentSpot } | null>(null);
  const [fadeMs, setFadeMs] = useState<number | null>(null);
  const [badgeMovedDuringGlide, setBadgeMovedDuringGlide] = useState(false);

  useLayoutEffect(() => () => { restTargets.delete(id); }, [id]);

  useEachFrame(() => {
    if (place || failed.current) return;
    const now = performance.now();
    placementStarted.current ??= now;
    if (now - placementStarted.current >= SEAT_PLACE_LIMIT_MS) {
      failed.current = true;
      skipCueLabel(id);
      return;
    }
    const host = seatPlate(slot);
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
    const next = placeBigMoment(
      spot, plate, { width: wordBox.width, height: wordBox.height }, momentKeepsOut(), momentTableKeepsOut(), phone,
    );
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
    if (!folding || reducedFold || !place || fadeMs !== null) return;
    if (holds && glide) return;
    const spot = holds ? momentSpot(slot, moment) : null;
    if (spot === null) {
      setFadeMs(Math.min(REDUCED_FADE_MS, cuePhaseLeftMs(id) ?? REDUCED_FADE_MS));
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
  }, [folding, reducedFold, place, fadeMs, holds, glide, slot, moment, id]);

  useLayoutEffect(() => {
    // If the plate moved during the glide, hand off without leaving a second symbol at the old endpoint.
    if (cue.arrived && holds && glide && !samePlace(glide.target, momentSpot(slot, moment))) setBadgeMovedDuringGlide(true);
  }, [cue.arrived, holds, glide, slot, moment]);

  const visible = place !== null && phase !== "travel";
  const outerFrames = reducedFold ? REDUCED_OUT : travelled ? null : reduced ? REDUCED_IN : GROW_FRAMES;
  const wordFrames = reducedFold ? null : folding ? WORD_OUT : travelled ? WORD_IN : null;
  useCueAnimation(outerRef, visible ? outerFrames : null, {
    duration: reducedFold || reduced ? REDUCED_FADE_MS : BIG_EMBLEM_MS.appear,
    easing: reducedFold ? "ease-in" : EASE_APPEAR,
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
            style={{ borderColor: seatColor, display: place && !place.showName ? "none" : undefined }}
          >
            {t(`badges.${moment}`)}
          </span>
        </div>,
        document.body,
  );
}
