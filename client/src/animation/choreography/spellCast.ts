import {
  boardFlightEndpoint, sourceElement, viewportCardPose, type CardPose,
} from "../../components/animation/cardVfx/cardAnchors.ts";
import { boardFlightMode } from "../../components/animation/cardVfx/cardFlightSpecs.ts";
import { flashCardArrival, playCardLanding, rememberCardLanding } from "../cardLanding.ts";
import { skipsDrawMotion } from "../cardFlightTiming.ts";
import { takeReleaseOrigin } from "../releaseOrigin.ts";
import { pendingCastHoldPose, stackCardPose } from "../stackAnchor.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { pendingCastObjectId } from "../../viewmodel/pendingCast.ts";
import type { BoardArcRequest, Choreography } from "../presenters/types.ts";

/** Capture a source once; the commit owner passes the same poses to either renderer. */
export const presentBoardFlight: Choreography = (effect, context) => {
  const spec = context.boardFlight;
  if (!spec) return;
  const { route, objectId, snapshotSeq, startFace, endFace, startBack, endBack } = spec;
  const mode = boardFlightMode(route);
  const release = takeReleaseOrigin(objectId);
  if (!mode || !(spec.pace > 0)) return;
  // No travel where motion is reduced or quality is minimal; an arriving permanent still gets a cue.
  const still = context.reduceMotion || skipsDrawMotion() || context.vfxQuality === "minimal";
  if (still && (mode !== "resolve-permanent" || effect.event.type !== "ZoneChanged")) return;
  const state = useGameStore.getState();
  const event = effect.event;
  if (event.type !== "SpellCast" && event.type !== "StackPushed" && event.type !== "ZoneChanged") return;
  const post = useAnimationStore.getState().animationNewState;
  const pending = event.type === "StackPushed";
  const incarnation = event.type === "ZoneChanged" ? event.data.record?.entered_incarnation
    : event.type === "SpellCast" ? event.data.cast_incarnation : undefined;
  const held = route.to === "Stack"
    ? viewportCardPose(document.querySelector<HTMLElement>(`[data-pending-cast-hold="${objectId}"]`)) : null;
  const measured = viewportCardPose(sourceElement(route, objectId));
  const point = !measured && !held && !release && route.from !== "Stack" ? context.classic.snapshotRect(objectId) : undefined;
  const from = held ?? release ?? (route.from === "Stack" ? stackCardPose(objectId) : measured)
    ?? (point ? { x: point.left + point.width / 2, y: point.top + point.height / 2, w: point.width, h: point.height, angleDeg: 0 } : null);
  const accepts: BoardArcRequest["accepts"] = (game, presentedEvents) => {
    if (game !== post || !presentedEvents?.has(event)) return false;
    if (pending) return pendingCastObjectId(game) === objectId;
    const object = game?.objects[objectId];
    return object?.zone === route.to && (incarnation == null || (object.incarnation ?? 0) === incarnation);
  };
  const launch = (aim: () => CardPose | null, initial: { x: number; y: number }) => {
    if (!from || context.presentationLifetime?.aborted) return;
    context.classic.spawnCastArc(from, initial, startFace, mode, spec.pace, {
      objectId, snapshotSeq, signal: context.presentationLifetime, from, aim, startBack, endBack, endFace,
      flight: spec,
      timing: context.boardTiming,
      accepts,
    });
  };
  if (mode === "resolve-permanent" && effect.event.type === "ZoneChanged") {
    rememberCardLanding(objectId, effect.event.data.record?.entered_incarnation, state.gameSessionGeneration, snapshotSeq, (surface) => {
      const pose = viewportCardPose(surface);
      const { gameState, presentedEvents } = useGameStore.getState();
      if (!pose || context.presentationLifetime?.aborted || !accepts(gameState, presentedEvents)) return;
      if (still) flashCardArrival(surface, spec.pace, snapshotSeq, context.presentationLifetime);
      else if (from) launch(() => viewportCardPose(surface), pose);
      else playCardLanding(surface, spec.pace, snapshotSeq, context.presentationLifetime);
    });
    return;
  }
  if (!from) return;
  if (route.to === "Stack") {
    const aim = () => pending ? pendingCastHoldPose() : stackCardPose(objectId);
    launch(aim, pending ? pendingCastHoldPose() : stackCardPose());
  } else {
    launch(() => boardFlightEndpoint(route, objectId), from);
  }
};
