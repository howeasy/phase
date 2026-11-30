import { animate, motion } from "framer-motion";
import { useLayoutEffect, useRef } from "react";
import { trackFlight } from "../../animation/presentationTail.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import type { CastArcMode } from "../../animation/presenters/types.ts";
import type { CardPose } from "./cardVfx/cardAnchors.ts";

import {
  BOARD_CAST_ARC_LIFT_PX,
  BOARD_CAST_ARC_TILT_DEG,
  BOARD_CAST_MS,
  BOARD_LAND_ARC_LIFT_PX,
  BOARD_LAND_ARC_TILT_DEG,
  BOARD_LAND_MS,
  BOARD_LAND_PRESS_MS,
  BOARD_LAND_PRESS_SCALE_X,
  BOARD_LAND_PRESS_SCALE_Y,
  BOARD_SPELL_FADE_MS,
  BOARD_SPELL_FADE_SCALE,
  FETCH_TRAVEL_MS,
  TOKEN_SOURCE_GLOW_MS,
  TOKEN_SOURCE_GLOW_BRIGHTNESS,
  boardArcSamples,
} from "../../animation/boardMotion.ts";

import {
  ResolvedAnimationImage,
  type AnimationImageSnapshot,
} from "./ResolvedAnimationImage.tsx";

interface CastArcAnimationProps {
  from: { x: number; y: number };
  to: { x: number; y: number };
  destinationPose?: CardPose;
  snapshot: AnimationImageSnapshot | null;
  mode: CastArcMode;
  objectId?: number;
  /** Effective global and category duration multiplier of the owning beat. */
  timeScale?: number;
  snapshotSeq?: number;
  onComplete: () => void;
}

const CARD_WIDTH = 80;
const CARD_HEIGHT = 112;

function CardTileFallback({ cardName }: { cardName: string | null }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        backgroundColor: "rgba(0,0,0,0.7)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "white",
        fontSize: "0.6rem",
        textAlign: "center",
        padding: 4,
      }}
    >
      {cardName}
    </div>
  );
}

function CastCardImage({ snapshot }: { snapshot: AnimationImageSnapshot | null }) {
  if (!snapshot) return <CardTileFallback cardName={null} />;
  return (
    <ResolvedAnimationImage
      snapshot={snapshot}
      size="normal"
      alt={snapshot.cardName}
      fallback={<CardTileFallback cardName={snapshot.cardName} />}
      style={{ width: "100%", height: "100%", objectFit: "cover" }}
    />
  );
}

/**
 * The board motion's cast, landing and spell flights (mock-up
 * `board-motion-mockup.html`): a nearly flat 260 ms glide to the stack, a
 * 280 ms set-down with a 110 ms press, and a 260 ms fade away to the graveyard.
 * No burst, ring or glow attends any of them.
 */
export function CastArcAnimation({
  from,
  to,
  destinationPose,
  snapshot,
  mode,
  timeScale = 1,
  snapshotSeq,
  objectId,
  onComplete,
}: CastArcAnimationProps) {
  useLayoutEffect(() => snapshotSeq ? trackFlight(snapshotSeq) : undefined, [snapshotSeq]);
  const cardRef = useRef<HTMLDivElement>(null);
  const finishedRef = useRef(false);
  const tokenSource = mode === "token-source";
  const waitingForTokens = useGameStore(s => tokenSource && snapshotSeq !== undefined && s.lastCommittedSeq < snapshotSeq);
  const abandoned = useAnimationStore(s => tokenSource && !!snapshotSeq && s.abandonedSnapshotSeq >= snapshotSeq);
  // `normal`, not `small`: this renders a bare image element with no ladder at
  // CARD_WIDTH 80 (160 device px at DPR 2), so the real 146px asset would
  // upscale. Requesting `normal` keeps this overlay byte-identical to before
  // `small` became a distinct asset.
  if (mode === "resolve-spell" || tokenSource) {
    // A resolving spell fades and shrinks on its way to its zone.
    return (
      <motion.div
        data-token-source-copy={tokenSource ? objectId : undefined}
        initial={{ x: 0, y: 0, opacity: 1, scale: 1 }}
        animate={waitingForTokens && !abandoned ? undefined : {
          x: to.x - from.x,
          y: to.y - from.y,
          opacity: 0,
          scale: BOARD_SPELL_FADE_SCALE,
        }}
        transition={{
          duration: abandoned ? 0 : (BOARD_SPELL_FADE_MS / 1000) * timeScale,
          delay: tokenSource && !abandoned ? .9 * timeScale : 0,
          ease: tokenSource ? [.3, .7, .25, 1] : [0.45, 0, 0.35, 1],
        }}
        onAnimationComplete={onComplete}
        style={{
          position: "fixed",
          left: from.x - CARD_WIDTH / 2,
          top: from.y - CARD_HEIGHT / 2,
          width: CARD_WIDTH,
          height: CARD_HEIGHT,
          pointerEvents: "none",
          zIndex: 45,
          borderRadius: 6,
          overflow: "hidden",
        }}
      >
        {tokenSource ? (
          <motion.div className="h-full w-full"
            animate={waitingForTokens || abandoned ? undefined : { filter: ["brightness(1)", `brightness(${TOKEN_SOURCE_GLOW_BRIGHTNESS})`, "brightness(1)"] }}
            transition={{ duration: TOKEN_SOURCE_GLOW_MS * timeScale / 1000, ease: [.3, .7, .25, 1] }}>
            <CastCardImage snapshot={snapshot} />
          </motion.div>
        ) : <CastCardImage snapshot={snapshot} />}
      </motion.div>
    );
  }

  const landing = mode === "resolve-permanent";
  const fetched = mode === "fetch";
  const samples = boardArcSamples(from, to, {
    lift: landing ? BOARD_LAND_ARC_LIFT_PX : BOARD_CAST_ARC_LIFT_PX,
    tilt: landing ? BOARD_LAND_ARC_TILT_DEG : BOARD_CAST_ARC_TILT_DEG,
  });
  const flightMs = fetched ? FETCH_TRAVEL_MS : landing ? BOARD_LAND_MS : BOARD_CAST_MS;
  const endWidth = destinationPose?.w ?? CARD_WIDTH;
  const endHeight = destinationPose?.h ?? CARD_HEIGHT;
  const endAngle = destinationPose?.angleDeg ?? 0;

  // A landed permanent takes the mock-up's barely visible press before the
  // overlay leaves; the real card now stands in its place.
  const finish = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    if (!landing || fetched || cardRef.current === null) {
      onComplete();
      return;
    }
    const element = cardRef.current;
    const halfMs = (BOARD_LAND_PRESS_MS / 2 / 1000) * timeScale;
    void Promise.resolve(
      animate(
        element,
        { scaleX: BOARD_LAND_PRESS_SCALE_X, scaleY: BOARD_LAND_PRESS_SCALE_Y },
        { duration: halfMs, ease: "linear" },
      ),
    )
      .then(() =>
        Promise.resolve(
          animate(element, { scaleX: 1, scaleY: 1 }, { duration: halfMs, ease: "linear" }),
        ),
      )
      .then(onComplete, onComplete);
  };

  return (
    <>
    {landing && <motion.div aria-hidden
      initial={{ x: 8, y: 12, opacity: 0, rotate: endAngle }}
      animate={{ x: [8, 5, 0], y: [12, 8, 0], opacity: [0, .3, 0], rotate: endAngle }}
      transition={{ duration: flightMs * timeScale / 1000, times: [0, .6, 1], ease: "linear" }}
      style={{ position: "fixed", left: to.x - endWidth / 2, top: to.y - endHeight / 2,
        width: endWidth, height: endHeight, borderRadius: 7, background: "#000",
        filter: "blur(8px)", pointerEvents: "none", zIndex: 44 }} />}
    <motion.div
      ref={cardRef}
      initial={{ x: 0, y: 0, rotate: 0, scale: 1, opacity: 1, width: CARD_WIDTH, height: CARD_HEIGHT }}
      animate={fetched ? { x: to.x - from.x + (CARD_WIDTH - endWidth) / 2, y: to.y - from.y + (CARD_HEIGHT - endHeight) / 2,
        rotate: endAngle, width: endWidth, height: endHeight } : {
        x: samples.map((sample, i) => sample.x - from.x + (CARD_WIDTH - endWidth) / 2 * i / (samples.length - 1)),
        y: samples.map((sample, i) => sample.y - from.y + (CARD_HEIGHT - endHeight) / 2 * i / (samples.length - 1)),
        rotate: samples.map((sample, i) => sample.rotateDeg + endAngle * i / (samples.length - 1)),
        width: endWidth,
        height: endHeight,
        scale: samples.map((sample) => sample.scale),
      }}
      transition={{
        duration: (flightMs / 1000) * timeScale,
        ease: fetched ? [.22, .8, .3, 1] : "linear",
      }}
      onAnimationComplete={finish}
      style={{
        position: "fixed",
        left: from.x - CARD_WIDTH / 2,
        top: from.y - CARD_HEIGHT / 2,
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        pointerEvents: "none",
        zIndex: 45,
        borderRadius: 6,
        overflow: "hidden",
      }}
    >
      <CastCardImage snapshot={snapshot} />
    </motion.div>
    </>
  );
}
