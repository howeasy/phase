import { useCallback } from "react";
import { revealPose, useRevealBatch, type RevealCardPlayback } from "./useRevealBatch.ts";

import {
  REVEAL_FAN_FLIGHT_MS,
  REVEAL_FAN_HOLD_MS,
  REVEAL_FAN_STAGGER_MS,
} from "../../animation/types.ts";
import { ResolvedAnimationImage } from "./ResolvedAnimationImage.tsx";
import type { MillCard } from "./MillRevealAnimation.tsx";

interface RippleRevealAnimationProps {
  cards: MillCard[];
  /** Origin the fan flies out from (the revealing player's library pile). */
  from: { x: number; y: number };
  /** Compresses the stagger, flight and hold with the step when presentation runs faster than 1. */
  timeScale?: number;
  snapshotSeq?: number;
  onComplete: () => void;
}

const CARD_WIDTH = 88;
const CARD_HEIGHT = 123;
const CARD_GAP = 12;

function RippleCardElement({ card }: { card: MillCard }) {
  const glowColor = card.colors.length > 0 ? card.colors[0] : "#f59e0b";

  return (
    <div
      style={{
        position: "fixed",
        left: 0,
        top: 0,
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        pointerEvents: "none",
        zIndex: 46,
        borderRadius: 7,
        overflow: "hidden",
        boxShadow: `0 0 14px ${glowColor}88, 0 4px 18px rgba(0,0,0,0.55)`,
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
                backgroundColor: "rgba(0,0,0,0.75)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "white",
                fontSize: "0.62rem",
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
            backgroundColor: "rgba(0,0,0,0.75)",
          }}
        />
      )}
    </div>
  );
}

/**
 * CR 702.60a + CR 701.20b: Ripple reveals the top N cards of the revealing
 * player's library WITHOUT moving them. This overlay fans those cards out from
 * the library pile, holds them face-up for every player to read, then fades —
 * the transient counterpart to `RevealOverlay`'s persistent strip (which only
 * renders while the same-named free-cast offer is open).
 *
 * Modeled on `MillRevealAnimation` but ends in a centered hold + fade rather
 * than a flight into the graveyard.
 */
export function RippleRevealAnimation({
  cards,
  from,
  timeScale = 1,
  snapshotSeq,
  onComplete,
}: RippleRevealAnimationProps) {
  // A non-positive scale is instant: there is no wall-clock duration to divide
  // by, and no frame worth presenting.
  const instant = timeScale <= 0 || cards.length === 0;

  const spanWidth =
    cards.length * CARD_WIDTH + (cards.length - 1) * CARD_GAP;
  const centerX = typeof window !== "undefined" ? window.innerWidth / 2 : 640;
  const rowY = typeof window !== "undefined" ? window.innerHeight * 0.3 : 240;
  const startX = centerX - spanWidth / 2 + CARD_WIDTH / 2;
  const playCard = useCallback<RevealCardPlayback>((element, index, start) => {
    const total = REVEAL_FAN_FLIGHT_MS + REVEAL_FAN_HOLD_MS;
    const x = startX + index * (CARD_WIDTH + CARD_GAP) - CARD_WIDTH / 2;
    const y = rowY - CARD_HEIGHT / 2;
    start(element, [
      revealPose(from.x - CARD_WIDTH / 2, from.y - CARD_HEIGHT / 2, 0.5, 0, 0),
      revealPose(x, y, 1, 1, REVEAL_FAN_FLIGHT_MS / total),
      revealPose(x, y, 1, 1, 0.9),
      revealPose(x, y, 0.85, 0, 1),
    ], { duration: total * timeScale, delay: index * REVEAL_FAN_STAGGER_MS * timeScale, fill: "both" });
  }, [from.x, from.y, startX, rowY, timeScale]);
  const root = useRevealBatch(playCard, cards.length, snapshotSeq, onComplete);
  if (instant) return null;

  return (
    <div ref={root} style={{ display: "contents" }}>
      {cards.map(card => <RippleCardElement key={card.objectId} card={card} />)}
    </div>
  );
}
