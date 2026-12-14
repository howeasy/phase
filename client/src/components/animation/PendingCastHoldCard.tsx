import { useEffect, useEffectEvent, useLayoutEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { GAME_Z } from "../../constants/ui.ts";
import type { ClassicPresenter } from "../../animation/presenters/types.ts";
import { holdFlightVeil } from "../../animation/presenters/flightVeilHold.ts";
import { pendingCastHoldPose, PENDING_CAST_HOLD_STYLE } from "../../animation/stackAnchor.ts";
import { objectBack } from "../../services/sleeves.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { pendingCastObjectId } from "../../viewmodel/pendingCast.ts";
import { CardBackFallback } from "../card/CardBackFallback.tsx";
import { ResolvedAnimationImage, visibleAnimationImageSnapshot } from "./ResolvedAnimationImage.tsx";
import { viewportCardPose, zoneSurface } from "./cardVfx/cardAnchors.ts";
const fill = { width: "100%", height: "100%", objectFit: "cover" } as const;

function subscribeVisibility(notify: () => void): () => void {
  document.addEventListener("visibilitychange", notify);
  return () => document.removeEventListener("visibilitychange", notify);
}
const readHidden = () => document.hidden;
/** One visual copy during the engine's outstanding cast, with no input surface. */
export function PendingCastHoldCard({ motionEnabled, flyingIds, spawn }: {
  motionEnabled: boolean;
  flyingIds: ReadonlySet<number>;
  spawn: ClassicPresenter["spawnCastArc"];
}) {
  const hidden = useSyncExternalStore(subscribeVisibility, readHidden, () => true);
  const game = useGameStore((s) => s.pendingUndoId == null ? s.gameState : null);
  const id = hidden || !motionEnabled ? null : pendingCastObjectId(game);
  const object = id === null ? null : game?.objects[id];
  const visibleId = object?.id;
  const generation = useGameStore((s) => s.gameSessionGeneration);
  const incarnation = object?.incarnation ?? 0;
  useLayoutEffect(() => {
    if (visibleId !== undefined) return holdFlightVeil(visibleId);
  }, [visibleId, generation, incarnation]);

  // The presenter is rebuilt on a quality or pace change: the store subscription must not follow it.
  const spawnReturn = useEffectEvent(spawn);
  useEffect(() => {
    if (!motionEnabled) return;
    return useGameStore.subscribe((next, previous) => {
      if (document.hidden || next.gameSessionGeneration !== previous.gameSessionGeneration
        || next.rewindCount !== previous.rewindCount || next.pendingUndoId !== null || previous.pendingUndoId !== null
        || next.lastCommittedSeq <= previous.lastCommittedSeq || pendingCastObjectId(next.gameState) !== null) return;
      const heldId = pendingCastObjectId(previous.gameState);
      if (heldId === null) return;
      const before = previous.gameState?.objects[heldId];
      const after = next.gameState?.objects[heldId];
      const prefs = usePreferencesStore.getState();
      const pace = prefs.animationSpeedMultiplier * prefs.pacingMultipliers.effects;
      if (!before || !after || (after.zone !== "Hand" && after.zone !== "Command") || after.zone !== before.zone
        || (after.incarnation ?? 0) !== (before.incarnation ?? 0) || !(pace > 0) || prefs.vfxQuality === "minimal") return;
      const { zone, owner } = after;
      const aim = () => viewportCardPose(zoneSurface(zone, heldId, owner));
      const from = pendingCastHoldPose();
      const face = visibleAnimationImageSnapshot(after);
      const back = objectBack(next.gameState, heldId);
      spawnReturn(from, from, face, "cast", pace, {
        objectId: heldId, snapshotSeq: next.lastCommittedSeq, from, aim, startBack: back, endBack: back, endFace: face,
        accepts: (state) => state === next.gameState,
      });
    });
  }, [motionEnabled]);

  if (!object || id === null) return null;
  const face = visibleAnimationImageSnapshot(object);
  const back = <CardBackFallback sleeve={objectBack(game, id)} style={fill} />;
  return createPortal(
    <div data-pending-cast-hold={id} aria-hidden="true" style={{
      position: "fixed", ...PENDING_CAST_HOLD_STYLE,
      // Below prompts: the copy waits while the player answers them.
      pointerEvents: "none", zIndex: GAME_Z.handReturn, borderRadius: 8, overflow: "hidden",
      visibility: flyingIds.has(id) ? "hidden" : undefined,
    }}>
      {face ? <ResolvedAnimationImage snapshot={face} size="normal" alt="" fallback={back} style={fill} /> : back}
    </div>,
    document.body,
  );
}
