import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { GameEvent, GameState, ObjectId } from "../../adapter/types.ts";
import { subscribeDrawMotion } from "../../animation/cardFlightTiming.ts";
import {
  MUTATE_FLIGHT_MS, MUTATE_GLOW_MS, MUTATE_LIFT, MUTATE_SETTLE_MS,
  mutateCardSize, mutateFlightFrame,
} from "../../animation/cardMutate.ts";
import {
  animateTileParts, copyTileFace, dropPileParts, faceKey, findTurnTile, fitMarkers,
  mirrorTilePaint, RING_ATTRIBUTE, ringTile, tileEffectPace, tileMembers, tilePaintsFace,
  TURNING_ATTRIBUTE, TURN_PICTURE_WAIT_MS, type TurningObject,
} from "../../animation/cardTurn.ts";
import { stackCardPose } from "../../animation/stackAnchor.ts";
import {
  endTileHolder, ownTile, releaseTile, tilesCoveredBefore, type TileOwner,
} from "../../animation/tileOwner.ts";
import { tileBox, tileZoom } from "../../animation/tilePose.ts";
import { paintReach, partsBeyond, partShape, tileShape, type Shape, type TilePart } from "../../animation/tileShape.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { scrollportClip, visibleCardFraction } from "../../utils/visibleRect.ts";
import { CardArtFallback } from "../card/CardArtFallback.tsx";
import type { CardPose } from "./cardVfx/cardAnchors.ts";
import {
  ResolvedAnimationImage, visibleAnimationImageSnapshot, type AnimationImageSnapshot,
} from "./ResolvedAnimationImage.tsx";

const MUTATING_ATTRIBUTE = "data-card-mutating";
/** All of the tile must show, short of the pixel that rounding can cut off. */
const MIN_LANDING_FRACTION = 0.98;

function landingRect(tile: HTMLElement): DOMRect | null {
  if (!tile.isConnected || tile.classList.contains("invisible") || tileMembers(tile).length !== 1) return null;
  const rect = tile.getBoundingClientRect();
  return visibleCardFraction(rect, scrollportClip(tile)) >= MIN_LANDING_FRACTION ? rect : null;
}

type Mutation = Extract<GameEvent, { type: "Mutated" }>["data"];

interface Flyer {
  key: number;
  id: ObjectId;
  target: ObjectId;
  from: CardPose;
  picture: AnimationImageSnapshot;
  root: HTMLDivElement | null;
  ready: boolean;
}

interface Merge extends TurningObject, TileOwner {
  flyer: Flyer;
  copy: HTMLElement;
  face: string;
  onTop: boolean;
  pace: number;
  frame?: number;
  landed: boolean;
  ring?: HTMLElement;
  glow?: HTMLElement;
  animations: Animation[];
}

/** A committed merge owns the old tile face until the spell lands. The spell
 *  has already left the visible stack during the top/bottom prompt. */
export function MutateLayer() {
  const events = useGameStore((s) => s.events);
  const state = useGameStore((s) => s.gameState);
  const [flyers, setFlyers] = useState<Flyer[]>([]);
  const place = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    const merges = new Map<ObjectId, Merge>();
    let pending: Flyer | undefined;
    let keys = 0;
    let cancelledThrough = -1;
    let mounted = true;

    const refresh = () => {
      if (!mounted) return;
      const visible = pending ? [pending] : [];
      for (const merge of merges.values()) if (!merge.landed) visible.push(merge.flyer);
      setFlyers((old) => old.length === visible.length && old.every((flyer, i) => flyer === visible[i]) ? old : visible);
    };

    const capture = (before: GameState, id: ObjectId, target: ObjectId): Flyer | undefined => {
      const spell = before.objects[id];
      if (spell?.zone !== "Stack" || spell.face_down
        || !before.stack.some((entry) => entry.id === id && entry.kind.type === "Spell")) return;
      const from = stackCardPose(id, { shownOnly: true });
      const picture = from && visibleAnimationImageSnapshot(spell);
      if (picture && from) return { key: ++keys, id, target, from, picture, root: null, ready: false };
    };

    const reveal = (merge: Merge) => {
      if (merge.flyer.root) merge.flyer.root.style.visibility = "hidden";
      merge.copy.remove();
      merge.ring?.remove();
      merge.ring = undefined;
      merge.tile?.removeAttribute(RING_ATTRIBUTE);
      merge.tile?.removeAttribute(TURNING_ATTRIBUTE);
      for (const animation of merge.animations) animation.cancel();
    };

    const release = (merge: Merge) => {
      if (merges.get(merge.id) !== merge) return;
      merges.delete(merge.id);
      if (merge.frame !== undefined) cancelAnimationFrame(merge.frame);
      reveal(merge);
      merge.glow?.remove();
      merge.tile?.removeAttribute(MUTATING_ATTRIBUTE);
      releaseTile(merge);
      if (!merge.landed) refresh();
    };

    const clear = () => {
      const hadPending = pending !== undefined;
      pending = undefined;
      for (const merge of merges.values()) release(merge);
      if (hadPending) refresh();
    };

    const land = (merge: Merge, tile: HTMLElement) => {
      merge.landed = true;
      reveal(merge);
      const glow = document.createElement("div");
      glow.className = "card-mutate-glow";
      glow.setAttribute("aria-hidden", "true");
      glow.setAttribute("data-live-mark", "");
      tile.append(glow);
      merge.glow = glow;
      refresh();
      if (typeof glow.animate !== "function") {
        release(merge);
        return;
      }
      merge.animations = animateTileParts(tile, "scale", [String(MUTATE_LIFT), "1"], {
        duration: MUTATE_SETTLE_MS * merge.pace, easing: "cubic-bezier(0.22,1,0.36,1)",
      });
      const fade = glow.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: MUTATE_GLOW_MS * merge.pace, easing: "ease-out",
      });
      merge.animations.push(fade);
      fade.onfinish = merge.end;
    };

    const fly = (merge: Merge, tile: HTMLElement) => {
      const deadline = performance.now() + TURN_PICTURE_WAIT_MS;
      const { flyer, pace, onTop, copy } = merge;
      // The layout effect only covers the tile. Wait a painted frame before
      // measuring the new layout and its marks.
      let painted = false;
      let start: number | undefined;
      let parts: TilePart[] = [];
      const draw = (now: number) => {
        const root = flyer.root;
        const card = root?.firstElementChild as HTMLElement | undefined;
        const rect = landingRect(tile);
        if (!rect) {
          release(merge);
          return;
        }
        if (painted) fitMarkers(copy, tile);
        if (painted && root && card && flyer.ready) {
          const box = tileBox(tile, rect);
          if (!(box.w > 0 && box.h > 0)) {
            release(merge);
            return;
          }
          if (start === undefined) {
            start = now;
            if (!onTop) {
              parts = partsBeyond(tile, box);
              merge.ring = ringTile(tile);
              merge.animations = animateTileParts(tile, "scale", ["1", String(MUTATE_LIFT)], {
                duration: MUTATE_FLIGHT_MS * pace, easing: "ease-out", fill: "forwards",
              });
            }
          }
          const progress = Math.min(1, (now - start) / (MUTATE_FLIGHT_MS * pace));
          if (progress === 1 && (tilePaintsFace(tile, merge.face) || now >= deadline)) {
            land(merge, tile);
            return;
          }
          const cover: Shape[] = [];
          if (merge.ring) {
            mirrorTilePaint(tile, merge.ring);
            const lift = Number.parseFloat(window.getComputedStyle(copy).scale) || 1;
            const shape = tileShape(box, tileZoom(tile), paintReach(merge.ring.style));
            cover.push({ ...shape, w: shape.w * lift, h: shape.h * lift, radius: shape.radius * lift });
            for (const part of parts) {
              const shape = partShape(part);
              if (shape) cover.push(shape);
            }
          }
          const frame = mutateFlightFrame(flyer.from, box, progress, onTop, cover);
          root.style.clipPath = frame.layerClip;
          root.style.visibility = "visible";
          card.style.transform = frame.transform;
          card.style.clipPath = frame.cardClip;
          card.style.boxShadow = frame.shadow;
        } else if (painted && now >= deadline) {
          release(merge);
          return;
        }
        painted = true;
        merge.frame = requestAnimationFrame(draw);
      };
      merge.frame = requestAnimationFrame(draw);
    };

    place.current = () => {
      for (const merge of merges.values()) {
        const tile = findTurnTile(merge);
        if (merge.tile) {
          if (tile !== merge.tile || tileMembers(merge.tile).length !== 1) release(merge);
          continue;
        }
        if (!tile || !landingRect(tile) || !ownTile(merge, tile)) {
          release(merge);
          continue;
        }
        dropPileParts(merge.copy);
        tile.append(merge.copy);
        tile.setAttribute(TURNING_ATTRIBUTE, "");
        tile.setAttribute(MUTATING_ATTRIBUTE, "");
        fly(merge, tile);
      }
    };

    const unsubscribeGame = useGameStore.subscribe((next, previous) => {
      if (next.gameSessionGeneration !== previous.gameSessionGeneration
        || next.rewindCount !== previous.rewindCount || next.pendingUndoId !== null) {
        clear();
        return;
      }
      const before = previous.gameState;
      const after = next.gameState;
      if (!before || !after) return;
      const published = next.events !== previous.events && next.eventsPresented && next.lastCommittedSeq > cancelledThrough;
      let mutations: Map<ObjectId, Mutation | null> | undefined;
      if (published) for (const event of next.events) {
        if (event.type !== "Mutated") continue;
        mutations ??= new Map();
        const id = event.data.merged_id;
        mutations.set(id, mutations.has(id) ? null : event.data);
      }
      const covered = mutations && tilesCoveredBefore(next);
      if (after !== before) {
        for (const merge of merges.values()) {
          const object = after.objects[merge.id];
          if (object?.zone !== "Battlefield" || (object.incarnation ?? 0) !== merge.incarnation
            || !object.merged_components?.includes(merge.flyer.id) || faceKey(object) !== merge.face) release(merge);
        }
      }
      const choice = after.waiting_for?.type === "MutateMergeChoice" ? after.waiting_for.data : undefined;
      if (!mutations && (after === before || (!choice && !pending))) return;
      const pace = tileEffectPace();
      for (const [id, mutation] of mutations ?? []) {
        const old = before.objects[id];
        const object = after.objects[id];
        if (old?.zone !== "Battlefield" || object?.zone !== "Battlefield") continue;
        const incarnation = old.incarnation ?? 0;
        const tile = findTurnTile({ id, incarnation });
        if (!tile) continue;
        // Never replay over an older effect's copy, or rewind through two
        // intermediate faces when only the final state was committed.
        if (covered?.has(tile)) {
          endTileHolder(tile);
          continue;
        }
        if (!mutation || pace === null || tile.classList.contains("invisible")
          || (object.incarnation ?? 0) !== incarnation || object.merge_kind !== "Mutate") continue;
        const merging = mutation.merging_id;
        const components = object.merged_components;
        if (!components?.includes(merging)) continue;
        // A prompt uses its captured pose; a single delivery can instead start
        // from the live stack entry before it leaves.
        const flyer = pending?.id === merging && pending.target === id ? pending : capture(before, merging, id);
        if (!flyer) continue;
        if (flyer === pending) pending = undefined;
        const merge: Merge = {
          id, incarnation, flyer, pace, onTop: components[0] === merging, face: faceKey(object),
          copy: copyTileFace(tile), tile: null, landed: false, animations: [], end: () => release(merge),
        };
        merges.set(id, merge);
      }
      if (after !== before && (choice?.merging_id !== pending?.id || choice?.target_id !== pending?.target)) {
        pending = choice && pace !== null ? capture(before, choice.merging_id, choice.target_id) : undefined;
        refresh();
      } else if (mutations) refresh();
    });

    const unsubscribeSteps = useAnimationStore.subscribe((next, previous) => {
      if (next.presentationCancellationGeneration === previous.presentationCancellationGeneration) return;
      cancelledThrough = Math.max(cancelledThrough, next.presentationSnapshotSeq);
      clear();
    });
    const stopIfStill = () => {
      if (tileEffectPace() === null) clear();
    };
    const unsubscribePreferences = usePreferencesStore.subscribe(stopIfStill);
    const unsubscribeMotion = subscribeDrawMotion(stopIfStill);
    return () => {
      mounted = false;
      unsubscribeGame();
      unsubscribeSteps();
      unsubscribePreferences();
      unsubscribeMotion();
      clear();
    };
  }, []);

  useLayoutEffect(() => place.current(), [events, state]);

  return flyers.length ? createPortal(flyers.map((flyer) => {
    const text = <CardArtFallback name={flyer.picture.cardName} className="absolute inset-0 h-full w-full" />;
    const shown = () => { flyer.ready = true; };
    return (
      <div key={flyer.key} ref={(root) => { flyer.root = root; }} className="card-mutate-layer" aria-hidden="true">
        <div className="card-mutate-card" style={mutateCardSize(flyer.from)}>
          <ResolvedAnimationImage snapshot={flyer.picture} size="normal" alt="" draggable={false}
            fallback={text} decodingFallback={text} onReady={shown} onExhausted={shown} />
        </div>
      </div>
    );
  }), document.body) : null;
}
