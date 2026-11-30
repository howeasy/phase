import { useCallback } from "react";
import { revealPose, useRevealBatch, type RevealCardPlayback } from "./useRevealBatch.ts";

import { batchGapMs, type BatchTiming } from "../../animation/batchTiming.ts";
import { MILL_REVEAL_FLIGHT_MS, MILL_REVEAL_STAGGER_MS } from "../../animation/types.ts";
import {
  ResolvedAnimationImage,
  type AnimationImageSnapshot,
} from "./ResolvedAnimationImage.tsx";

export interface MillCard {
  objectId: number;
  snapshot: AnimationImageSnapshot | null;
  colors: string[];
}

interface MillRevealAnimationProps {
  cards: MillCard[];
  /** Where this reveal's first card falls in its step's mill batch. */
  timing: BatchTiming;
  from: { x: number; y: number };
  to: { x: number; y: number };
  /** Scales the flight, and the stagger's base, when presentation runs faster than 1. */
  timeScale?: number;
  snapshotSeq?: number;
  onComplete: () => void;
}

const CARD_WIDTH = 80;
const CARD_HEIGHT = 112;

function MillCardElement({ card }: { card: MillCard }) {
  // `normal`, not `small`: this renders a bare image element with no ladder at
  // CARD_WIDTH 80 (160 device px at DPR 2), so the real 146px asset would
  // upscale. Requesting `normal` keeps this overlay byte-identical to before
  // `small` became a distinct asset.

  return (
    <div
      style={{
        position: "fixed",
        left: 0,
        top: 0,
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        pointerEvents: "none",
        zIndex: 45,
        borderRadius: 6,
        overflow: "hidden",
      }}
    >
      {card.snapshot ? (
        <ResolvedAnimationImage
          snapshot={card.snapshot}
          size="normal"
          alt={card.snapshot.cardName}
          fallback={(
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
              {card.snapshot.cardName}
            </div>
          )}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      ) : (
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
        </div>
      )}
      <div
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: 6,
          pointerEvents: "none",
        }}
      />
    </div>
  );
}

export function MillRevealAnimation({
  cards,
  timing,
  from,
  to,
  timeScale = 1,
  snapshotSeq,
  onComplete,
}: MillRevealAnimationProps) {
  // One gap for the batch: every card keeps the base 80 ms, and the step
  // lasts until the last card lands. Nothing is compressed to fit.
  const gapMs = batchGapMs(MILL_REVEAL_STAGGER_MS, timeScale);
  // Departures count from the step's start. A card presented after its turn
  // leaves at once but still flies its whole length; the step covers the delay.
  const elapsedMs = timing.elapsedMs ?? 0;
  const playCard = useCallback<RevealCardPlayback>((element, i, start) => {
    const delay = Math.max(0, (timing.index + i) * gapMs - elapsedMs);
    const duration = MILL_REVEAL_FLIGHT_MS * timeScale;
    const options = { delay, duration, fill: "both" as const };
    const halfW = CARD_WIDTH / 2, halfH = CARD_HEIGHT / 2;
    start(element, [
      revealPose(from.x - halfW, from.y - halfH, 0.6, 0, 0),
      revealPose((from.x + to.x) / 2 - halfW, Math.min(from.y, to.y) - 60 - halfH, 1, 1, 0.4),
      revealPose(to.x - halfW, to.y - halfH, 0.8, 0, 1),
    ], options);
    const color = cards[i].colors[0] ?? "#6366f1";
    start(element.lastElementChild!, [
      { boxShadow: `0 0 4px ${color}33`, offset: 0 },
      { boxShadow: `0 0 16px ${color}99`, offset: 0.4 },
      { boxShadow: `0 0 8px ${color}66`, offset: 1 },
    ], options);
  }, [cards, from.x, from.y, to.x, to.y, timing.index, gapMs, elapsedMs, timeScale]);
  const root = useRevealBatch(playCard, cards.length, snapshotSeq, onComplete);
  if (timeScale <= 0 || !cards.length) return null;

  return (
    <div ref={root} style={{ display: "contents" }}>
      {cards.map(card => <MillCardElement key={card.objectId} card={card} />)}
    </div>
  );
}
