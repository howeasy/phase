import { type CSSProperties, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import {
  CUE_PHASE_MS, REDUCED_FADE_MS, skipCueLabel, useMomentCue, type CueSlot, type Moment, type MomentCue,
} from "../../animation/momentCues.ts";
import { useCueAnimation } from "../../hooks/useCueAnimation.ts";
import { isArtLoaded, useDesignationTokenArt } from "../../hooks/useDesignationTokenArt.ts";
import { samePlace, useEachFrame } from "../../hooks/useEachFrame.ts";
import { useIsPhoneScreen } from "../../hooks/useIsPhoneScreen.ts";
import { useMediaQuery } from "../../hooks/useMediaQuery.ts";
import { getPerspectivePlayerId } from "../../hooks/usePlayerId.ts";
import { useSeatColor } from "../../hooks/useSeatColor.ts";
import { firstRendered } from "../animation/cardVfx/cardAnchors.ts";
import { type MomentPlacement, placeAtTableBadge, placeInPlate, placeOnHandChip, placeUnderPlate, seatPlate } from "./momentPlacement.ts";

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
const FADE = { open: [{ opacity: 0 }, { opacity: 1 }], fold: [{ opacity: 1 }, { opacity: 0 }] };
const FRAMES = {
  pill: { left: pillFrames(PILL_ART_CLIP.left), right: pillFrames(PILL_ART_CLIP.right) },
  strip: { open: [{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }], fold: [{ transform: "scaleY(1)" }, { transform: "scaleY(0)" }] },
};
const OPEN_MS = { pill: 320, strip: 220 };
const FOLD_MS = { pill: CUE_PHASE_MS.fold, strip: 220 };
const OPEN_EASING = "cubic-bezier(.22,1,.36,1)";

/**
 * The words of the cue `slot` shows now, inside the element that holds this
 * component: a seat's plate, your hand counter, or the day/night badge. A seat
 * can have several of them on the page; only the one the player looks at shows
 * the label. It is decoration: it takes no taps, no focus and no room, and the
 * badge itself tells assistive technology.
 */
export function MomentCueLabel({ slot }: { slot: CueSlot }) {
  const cue = useMomentCue(slot);
  if (!cue || (cue.phase !== "label" && cue.phase !== "fold")) return null;
  return <CueLabel key={cue.id} cue={cue} />;
}

function placeLabel(host: HTMLElement, { slot, moment }: MomentCue, textPx: number, phone: boolean) {
  if (slot === "table") return placeAtTableBadge(host, textPx);
  // The hand counter beside an upright phone's buttons, not the one in the status row.
  if (host.matches("[data-hand-chip]")) return host.closest("[data-mobile-action-left]") ? placeOnHandChip(host, textPx) : null;
  if (seatPlate(slot) !== host) return null;
  if (slot === getPerspectivePlayerId() && firstRendered("[data-mobile-action-left] [data-hand-chip]")) return null;
  const inPlate = placeInPlate(host, moment, textPx, phone);
  const tight = inPlate === "none" || inPlate?.form === "strip";
  return phone && slot !== getPerspectivePlayerId() && tight ? placeUnderPlate(host, textPx) : inPlate;
}

function CueLabel({ cue }: { cue: MomentCue }) {
  const { t } = useTranslation("game");
  const { id, slot, moment, phase } = cue;
  const phone = useIsPhoneScreen();
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const seatColor = useSeatColor(slot === "table" ? null : slot);
  const color = slot === "table" ? TABLE_COLOR : seatColor;
  const rootRef = useRef<HTMLSpanElement>(null);
  const bodyRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  /** The words' width at a pill's size, read before anything narrows them. */
  const textPx = useRef<number | null>(null);
  const [placement, setPlacement] = useState<MomentPlacement | null>(null);

  // A badge row refits after the label mounts, and again with each new badge: life must not end up under the label.
  useEachFrame(() => {
    const host = rootRef.current?.parentElement;
    if (!host || !textRef.current) return;
    textPx.current ??= textRef.current.offsetWidth;
    const next = placeLabel(host, cue, textPx.current, phone);
    if (next === "none") skipCueLabel(id);
    else if (!samePlace(next, placement)) flushSync(() => setPlacement(next));
  });

  const form = placement?.form ?? "pill";
  const art = placement?.art ?? "left";
  const step = phase === "fold" ? "fold" : "open";
  // Reduced motion switched on while the label opens leaves it standing, instead of fading it in again.
  const [reducedAtStart] = useState(reduced);
  const frames = reduced ? FADE : form === "pill" ? FRAMES.pill[art] : FRAMES.strip;
  const still = !placement || (step === "open" && reduced !== reducedAtStart);
  useCueAnimation(bodyRef, still ? null : frames[step], {
    duration: reduced ? REDUCED_FADE_MS : (step === "open" ? OPEN_MS : FOLD_MS)[form],
    easing: step === "open" ? OPEN_EASING : "ease-in-out",
  });

  const words = <span ref={textRef} className="min-w-0 truncate">{t(`badges.${moment}`)}</span>;
  const body = (
    <span
      ref={bodyRef}
      className={form === "pill"
        ? `flex w-max items-center gap-[7px] rounded-[16px] border border-(--cue) bg-[#0b1120] text-[14px] font-bold leading-none whitespace-nowrap text-slate-50 shadow-[0_0_18px_-4px_var(--cue)] ${
          art === "left" ? "pl-[3px] pr-[13px]" : "flex-row-reverse justify-between pl-[13px] pr-[3px]"}`
        : "flex w-max origin-top items-center justify-center rounded-b-[7px] border-b border-(--cue) bg-[color-mix(in_srgb,var(--cue)_32%,#0b1120)] px-1 text-[11px] font-bold leading-none whitespace-nowrap text-slate-50"}
      style={{ "--cue": color, zoom: placement?.zoom, width: placement?.width, height: placement?.height } as CSSProperties}
    >
      {form === "pill" && (
        <span className="relative flex h-[26px] w-[26px] shrink-0 items-center justify-center overflow-hidden rounded-full">
          <MomentArt moment={moment} />
        </span>
      )}
      {words}
    </span>
  );
  const marks = {
    "aria-hidden": true,
    "data-moment-cue": moment,
    "data-form": placement ? form : undefined,
  };
  const at = { left: placement?.left ?? 0, top: placement?.top ?? 0, visibility: placement ? undefined : "hidden" as const };
  const look = "pointer-events-none block text-left normal-case tracking-normal";
  // Outside its host the label goes on the page's top layer; the empty span stays to find the host by.
  if (placement?.outside) {
    return (
      <span ref={rootRef} hidden>
        {createPortal(<span {...marks} className={`${look} fixed z-[45]`} style={at}>{body}</span>, document.body)}
      </span>
    );
  }
  return (
    <span ref={rootRef} {...marks} className={`${look} absolute z-30`} style={at}>
      {body}
    </span>
  );
}
