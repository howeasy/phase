import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  boardFlightFrame, boardFlightMs, boardFlightWashAmount, BOARD_LAND_PRESS_MS,
  type BoardFlightMode,
} from "../../animation/boardMotion.ts";
import type { BoardArcRequest } from "../../animation/presenters/types.ts";
import type { BackPresentation } from "../../services/sleeves.ts";
import { CardBackFallback } from "../card/CardBackFallback.tsx";

import {
  ResolvedAnimationImage,
  type AnimationImageSnapshot,
} from "./ResolvedAnimationImage.tsx";

interface CastArcAnimationProps {
  from: { x: number; y: number };
  to: { x: number; y: number };
  snapshot: AnimationImageSnapshot | null;
  mode: BoardFlightMode;
  board?: BoardArcRequest;
  /** Compresses the flight with its step when presentation runs faster than 1. */
  timeScale?: number;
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

const fill = { width: "100%", height: "100%", objectFit: "cover" } as const;

function CastCardImage({ snapshot, sleeve }: { snapshot: AnimationImageSnapshot | null; sleeve?: BackPresentation }) {
  if (!snapshot) return <CardBackFallback sleeve={sleeve} style={fill} />;
  return (
    <ResolvedAnimationImage
      snapshot={snapshot}
      size="normal"
      alt={snapshot.cardName}
      fallback={<CardTileFallback cardName={snapshot.cardName} />}
      style={fill}
    />
  );
}

export function CastArcAnimation({
  from,
  to,
  snapshot,
  mode,
  timeScale = 1,
  board,
  onComplete,
}: CastArcAnimationProps) {
  const nodeRef = useRef<HTMLDivElement>(null);
  const arrivalRef = useRef<HTMLDivElement>(null);
  const departureRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = nodeRef.current;
    if (!node) return;
    const origin = board?.from ?? { ...from, w: CARD_WIDTH, h: CARD_HEIGHT, angleDeg: 0 };
    const duration = boardFlightMs(mode) * timeScale;
    const pressMs = mode === "resolve-permanent" ? BOARD_LAND_PRESS_MS * timeScale : 0;
    let began: number | undefined;
    let frame: number;
    const tick = (now: number) => {
      if (board?.signal?.aborted || !(duration > 0)) {
        onComplete();
        return;
      }
      const destination = board ? board.aim() : { ...to, w: CARD_WIDTH, h: CARD_HEIGHT, angleDeg: 0 };
      if (!destination) {
        onComplete();
        return;
      }
      began ??= Math.max(now, board?.timing?.leaveAtMs ?? now);
      const elapsed = Math.max(0, now - began);
      const { t, x, y, w, h, angleDeg, scaleX, scaleY, alpha } = boardFlightFrame(mode, origin, destination, elapsed, duration, pressMs);
      node.style.width = `${w}px`;
      node.style.height = `${h}px`;
      node.style.transform = `translate(${x - w / 2}px, ${y - h / 2}px) rotate(${angleDeg}deg) scale(${scaleX}, ${scaleY})`;
      node.style.visibility = "visible";
      node.style.opacity = String(alpha);
      const wash = board?.timing?.wash;
      if (wash) {
        const amount = boardFlightWashAmount(now, wash);
        const hue = wash.look === "water" ? amount * 160 : 0;
        node.style.filter = `grayscale(${amount * 0.8}) brightness(${1 + amount * 0.25}) sepia(${amount * 0.2}) hue-rotate(${hue}deg)`;
      }
      if (board && arrivalRef.current) arrivalRef.current.style.visibility = t >= 0.5 ? "inherit" : "hidden";
      if (departureRef.current) departureRef.current.style.visibility = t < 0.5 ? "inherit" : "hidden";
      if (elapsed >= duration + pressMs) onComplete();
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [board, from, mode, onComplete, timeScale, to]);

  return createPortal(
    <div ref={nodeRef} data-board-card-flight={mode} aria-hidden="true" style={{
      position: "fixed", left: 0, top: 0, pointerEvents: "none", zIndex: 46,
      visibility: "hidden", borderRadius: 8, overflow: "hidden",
    }}>
      <div ref={arrivalRef} style={{ position: "absolute", inset: 0, visibility: board ? "hidden" : undefined }}>
        <CastCardImage snapshot={board ? board.endFace : snapshot} sleeve={board?.endBack} />
      </div>
      {board && (
        <div ref={departureRef} style={{ position: "absolute", inset: 0 }}>
          <CastCardImage snapshot={snapshot} sleeve={board.startBack} />
        </div>
      )}
    </div>, document.body,
  );
}
