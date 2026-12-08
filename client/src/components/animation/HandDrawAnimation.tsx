import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { CLASSIC_DRAW_FLIGHT_MS, DRAW_LANDING_MS } from "../../animation/cardFlightTiming.ts";
import type { ActiveHandDraw } from "../../animation/presenters/types.ts";
import { GAME_Z } from "../../constants/ui.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { CardBackFallback } from "../card/CardBackFallback.tsx";
import { CARD_IMAGE_REVEAL_MAX_MS } from "../card/DecodedCardImage.tsx";
import { ResolvedAnimationImage } from "./ResolvedAnimationImage.tsx";
import { drawFaceReady, drawHandSurface, measureDrawHandCard, type CardPose } from "./cardVfx/cardAnchors.ts";

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (t: number) => Math.min(1, Math.max(0, t));
const ease = (t: number) => 1 - (1 - t) ** 3;
const side = { position: "absolute", inset: 0, backfaceVisibility: "hidden" } as const;
const fill = { width: "100%", height: "100%", objectFit: "cover" } as const;

function between(from: CardPose, to: CardPose, t: number): CardPose {
  const turn = ((to.angleDeg - from.angleDeg + 540) % 360) - 180;
  return {
    x: lerp(from.x, to.x, t), y: lerp(from.y, to.y, t),
    w: lerp(from.w, to.w, t), h: lerp(from.h, to.h, t),
    angleDeg: from.angleDeg + turn * t,
  };
}

/** The projection covers the slot through commit and the first unveiled paint. */
export function HandDrawAnimation({ draw }: { draw: ActiveHandDraw }) {
  const shell = useRef<HTMLDivElement>(null);
  const faces = useRef<HTMLDivElement>(null);
  const departureBack = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = shell.current;
    if (!node) return;
    const { from, to, pace, delayMs, snapshot, startsFaceUp, snapshotSeq, objectId, ownerId } = draw;
    const launchAt = performance.now() + delayMs;
    const duration = CLASSIC_DRAW_FLIGHT_MS * pace;
    const flip = from !== null && snapshot !== null && !startsFaceUp;
    let frame = 0;
    let committedAt: number | undefined;
    let landingAt: number | undefined;
    let missingFrames = 0;
    let parked = false;
    let released = false;
    const paint = (pose: CardPose) => {
      node.style.width = `${pose.w}px`;
      node.style.height = `${pose.h}px`;
      node.style.transform = `translate(${pose.x - pose.w / 2}px, ${pose.y - pose.h / 2}px) rotate(${pose.angleDeg}deg)`;
    };
    const tick = (now: number) => {
      if (released || draw.signal?.aborted) {
        draw.complete();
        return;
      }
      if (now >= launchAt) {
        node.style.visibility = "visible";
        const t = clamp((now - launchAt) / duration);
        if (departureBack.current) departureBack.current.style.visibility = t < 0.5 ? "inherit" : "hidden";
        if (faces.current && flip) faces.current.style.transform = `rotateY(${180 * (1 - ease(t))}deg)`;
        if (!from) node.style.opacity = String(ease(t));
        if (t < 1 || useGameStore.getState().lastCommittedSeq < snapshotSeq) {
          if (parked) {
            frame = requestAnimationFrame(tick);
            return;
          }
          parked = t >= 1;
          const pose = from ? between(from, to, ease(t)) : to;
          if (from) {
            const lift = Math.sin(Math.PI * t);
            pose.y -= lift * to.h * 0.24;
            pose.w *= 1 + lift * 0.14;
            pose.h *= 1 + lift * 0.14;
          }
          paint(pose);
        } else {
          committedAt ??= now;
          const target = drawHandSurface(objectId, ownerId);
          if (target) {
            missingFrames = 0;
            landingAt ??= now;
            const settle = clamp((now - landingAt) / (DRAW_LANDING_MS * pace));
            paint(between(to, measureDrawHandCard(target).pose, ease(settle)));
            released = settle >= 1 && (drawFaceReady(target) || now - committedAt >= CARD_IMAGE_REVEAL_MAX_MS);
          } else {
            released = ++missingFrames >= 3;
          }
          if (released) draw.release();
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [draw]);

  const back = <CardBackFallback sleeve={draw.endBack ?? draw.startBack} style={fill} />;
  const flight = (
    <div
      ref={shell}
      data-hand-draw-flight
      aria-hidden="true"
      className="rounded-lg shadow-lg"
      style={{
        position: "fixed", left: 0, top: 0, pointerEvents: "none", visibility: "hidden",
        zIndex: draw.layer === "review" ? GAME_Z.modal + 1 : GAME_Z.handDrag,
      }}
    >
      {draw.snapshot ? (
        <div ref={faces} style={{ ...fill, transformStyle: "preserve-3d" }}>
          <div className="overflow-hidden rounded-lg" style={side}>
            <ResolvedAnimationImage
              snapshot={draw.snapshot}
              alt=""
              size="normal"
              decodingFallback={back}
              fallback={<div className="flex h-full items-center justify-center bg-slate-800 p-1 text-center text-xs text-white">{draw.snapshot.cardName}</div>}
              style={fill}
            />
          </div>
          <div className="overflow-hidden rounded-lg" style={{ ...side, transform: "rotateY(180deg)" }}>
            <CardBackFallback sleeve={draw.startBack} style={fill} />
          </div>
        </div>
      ) : (
        <div className="h-full overflow-hidden rounded-lg">
          {back}
          {draw.from && draw.startBack?.seat !== draw.endBack?.seat && (
            <div ref={departureBack} style={{ position: "absolute", inset: 0 }}>
              <CardBackFallback sleeve={draw.startBack} className="rounded-lg" style={fill} />
            </div>
          )}
        </div>
      )}
    </div>
  );
  const hand = draw.layer === "opponent"
    ? document.querySelector(`[data-opponent-hand="${draw.ownerId}"]`)
    : null;
  const host = hand
    ? document.querySelector(`[data-opponent-draw-host="${draw.ownerId}"]`) ?? hand.closest('[data-flex-zone="opp-row"]')
    : null;
  return createPortal(flight, host ?? document.body);
}
