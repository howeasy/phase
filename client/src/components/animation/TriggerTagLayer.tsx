import { motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { ObjectId, StackEntry, StackEntryDisplay } from "../../adapter/types.ts";
import { GAME_Z_LAYER } from "../../constants/ui.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { stackEntryDescription } from "../../utils/stackEntryDescription.ts";
import { whenCardsSettle } from "../../utils/whenCardsSettle.ts";
import { RichLabel } from "../mana/RichLabel.tsx";
import { useLiveElementRects } from "../../hooks/useLiveElementRects.ts";

const TAG_WIDTH_PX = 160;
const TAG_HEIGHT_PX = 40;
const TAG_GAP_PX = 6;
/** Appearance spacing between tags created by one commit. */
const TAG_STAGGER_MS = 420;
/** Full lifetime at the reference duration multiplier. */
const TAG_LIFE_MS = 2400;
/** The card's border stays this long after its tag, fading over the last part. */
const BORDER_LINGER_MS = 200;
const BORDER_FADE_MS = 250;
/** Fractions of the lifetime: the tag has risen (270 ms), and starts to leave
 *  (330 ms before the end). */
const TAG_ARRIVED = 270 / TAG_LIFE_MS;
const TAG_LEAVING = 1 - 330 / TAG_LIFE_MS;
/** How far the tag travels out of its card, and drifts as it leaves. */
const TAG_RISE_PX = 26;
const TAG_DRIFT_PX = 8;
/** The gold shared by the tag's edge and its card's outline. */
const TAG_GOLD = "#f2c14e";

interface TriggerTag {
  key: string;
  entryId: ObjectId;
  /** Card element the tag was measured against. A collapsed group shares one. */
  anchor: HTMLElement;
  /** Slot above or below the anchor, so tags on one card never share a position. */
  depth: number;
  text: string;
  left: number;
  top: number;
  width: number;
  delayMs: number;
  lifetimeMs: number;
  /** Which way is out of the card: 1 for a tag above it, -1 for one below. */
  rise: 1 | -1;
  endsAt: number;
}

interface TagCandidate {
  entry: StackEntry;
  text: string;
  element: HTMLElement;
  resolved: boolean;
}

const EMPTY_TAG_LIST: TriggerTag[] = [];
const EMPTY_DETAILS: Record<string, StackEntryDisplay> = {};

function findSourceCard(sourceId: ObjectId): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>(`[data-object-id="${sourceId}"]`) ??
    document.querySelector<HTMLElement>(`[data-grouped-ids~="${sourceId}"]`)
  );
}

interface Frame {
  left: number;
  top: number;
  width: number;
  height: number;
}

function placement(
  rect: Frame,
  stackIndex: number,
  frame: Frame,
): { left: number; top: number; width: number; rise: 1 | -1 } {
  const width = Math.min(TAG_WIDTH_PX, Math.max(40, frame.width - 8));
  const maxLeft = Math.max(4, frame.width - width - 4);
  // Card coordinates are viewport-relative; the layer is fixed to its own
  // containing block, which `contain-paint` can make narrower than the window.
  const cardLeft = rect.left - frame.left;
  const cardTop = rect.top - frame.top;
  const centerX = cardLeft + rect.width / 2;
  const left = Math.min(Math.max(centerX - width / 2, 4), maxLeft);

  // Below a card in the top half, above one in the bottom half.
  const below = cardTop + rect.height / 2 < frame.height / 2;
  const step = TAG_HEIGHT_PX + TAG_GAP_PX;
  const rawTop = below
    ? cardTop + rect.height + TAG_GAP_PX + stackIndex * step
    : cardTop - TAG_GAP_PX - TAG_HEIGHT_PX - stackIndex * step;
  const top = Math.min(Math.max(rawTop, 4), Math.max(4, frame.height - TAG_HEIGHT_PX - 4));
  return { left, top, width, rise: below ? -1 : 1 };
}

/** Outlines the source card in the tag's gold, outlasting the tag and then
 *  fading. An outline leaves the card's own glows and rings in place. */
function outlineCard(
  element: HTMLElement,
  delayMs: number,
  tagMs: number,
  speedScale: number,
): Animation | null {
  if (typeof element.animate !== "function") return null;
  const durationMs = tagMs + BORDER_LINGER_MS * speedScale;
  const gold = { outline: `2px solid ${TAG_GOLD}`, outlineOffset: "0px" };
  return element.animate(
    [
      { ...gold, offset: 0 },
      { ...gold, offset: 1 - (BORDER_FADE_MS * speedScale) / durationMs },
      { ...gold, outlineColor: "transparent", offset: 1 },
    ],
    { delay: delayMs, duration: durationMs },
  );
}

/**
 * Tags rising from the battlefield cards whose triggered abilities just reached
 * the stack. Driven by committed `events` (the board and stack only render the
 * committed state), never by an animation step, so an entering creature is on
 * the page when its own action is announced.
 */
export function TriggerTagLayer() {
  const events = useGameStore((s) => s.events);
  const stack = useGameStore((s) => s.gameState?.stack);
  const generation = useGameStore((s) => s.gameSessionGeneration);
  const rewindCount = useGameStore((s) => s.rewindCount);
  const reducedMotion = useReducedMotion() === true;
  const [tags, setTags] = useState<TriggerTag[]>(EMPTY_TAG_LIST);

  const tagsRef = useRef<TriggerTag[]>(EMPTY_TAG_LIST);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const anchors = new Map<string, readonly Element[]>(tags.map(tag => [tag.key, [tag.anchor]]));
  if (tags.length > 0 && rootRef.current) anchors.set("layer", [rootRef.current]);
  const liveRects = useLiveElementRects(anchors);
  const taggedEntryIds = useRef<Set<ObjectId>>(new Set());
  const lastEvents = useRef(events);
  const lastGeneration = useRef(generation);
  const lastRewind = useRef(rewindCount);
  const timers = useRef<Set<number>>(new Set());
  const tagKeySeed = useRef(0);
  /** Cancels for tags still waiting on their card to land. */
  const waits = useRef<Set<() => void>>(new Set());
  // Only a tag still waiting to land can use a resolution notice.
  const pending = useRef(new Map<ObjectId, TagCandidate>());
  const outlines = useRef<Set<Animation>>(new Set());

  const cancelPendingAndOutlines = useCallback(() => {
    for (const cancel of waits.current) cancel();
    waits.current.clear();
    pending.current.clear();
    for (const outline of outlines.current) outline.cancel();
    outlines.current.clear();
  }, []);

  const publish = useCallback((next: TriggerTag[]) => {
    tagsRef.current = next.length === 0 ? EMPTY_TAG_LIST : next;
    setTags(tagsRef.current);
  }, []);

  const removeTag = useCallback(
    (key: string) => {
      publish(tagsRef.current.filter((tag) => tag.key !== key));
    },
    [publish],
  );

  const scheduleRemoval = useCallback(
    (key: string, afterMs: number) => {
      const timer = window.setTimeout(() => {
        timers.current.delete(timer);
        removeTag(key);
      }, afterMs);
      timers.current.add(timer);
    },
    [removeTag],
  );

  const clearAll = useCallback(() => {
    for (const timer of timers.current) window.clearTimeout(timer);
    timers.current.clear();
    cancelPendingAndOutlines();
    taggedEntryIds.current.clear();
    publish(EMPTY_TAG_LIST);
  }, [publish, cancelPendingAndOutlines]);

  // An id is spent only while its entry stands: once it has left the stack, a
  // later push under that id (an undone action taken again) is a new entry. A
  // restore need not report events, so this follows the stack itself.
  useLayoutEffect(() => {
    for (const id of taggedEntryIds.current) {
      if (!stack?.some((entry) => entry.id === id)) taggedEntryIds.current.delete(id);
    }
  }, [stack]);

  useLayoutEffect(() => {
    // A new session owns no tag and no timer from the previous one. Consuming the
    // events present at this boundary keeps a rejoin/resync commit from tagging.
    if (generation !== lastGeneration.current || rewindCount !== lastRewind.current) {
      lastGeneration.current = generation;
      lastRewind.current = rewindCount;
      lastEvents.current = events;
      clearAll();
      for (const entry of useGameStore.getState().gameState?.stack ?? []) taggedEntryIds.current.add(entry.id);
      return;
    }
    // Mount/StrictMode and re-renders replay the same committed array.
    if (events === lastEvents.current) return;
    lastEvents.current = events;
    if (events.length === 0) return;
    for (const event of events) {
      if (event.type !== "StackResolved") continue;
      const candidate = pending.current.get(event.data.object_id);
      if (candidate) candidate.resolved = true;
    }
    if (typeof document === "undefined" || document.visibilityState === "hidden") return;

    const prefs = usePreferencesStore.getState();
    const speed = prefs.animationSpeedMultiplier * prefs.pacingMultipliers.effects;
    if (!(speed > 0)) return;

    const { gameState } = useGameStore.getState();
    if (!gameState) return;

    const stackById = new Map(gameState.stack.map((entry) => [String(entry.id), entry]));
    const detailsByEntry = gameState.derived?.stack_entry_details ?? EMPTY_DETAILS;
    const queued = new Set<ObjectId>();
    const candidates: TagCandidate[] = [];

    for (const event of events) {
      if (event.type !== "StackPushed") continue;
      const entry = stackById.get(String(event.data.object_id));
      if (!entry || entry.kind.type !== "TriggeredAbility") continue;
      if (taggedEntryIds.current.has(entry.id) || queued.has(entry.id)) continue;
      const source = gameState.objects[String(entry.source_id)];
      if (!source || source.zone !== "Battlefield") continue;

      // Only the committed stack entry and its display row carry the words;
      // the source object supplies the same `~` substituent StackEntry uses.
      const details = detailsByEntry[String(entry.id)];
      const sourceName =
        details?.source_name || entry.kind.data.source_name || source.name || "";
      const text = stackEntryDescription(entry, details, sourceName);
      if (!text) continue;

      const element = findSourceCard(entry.source_id);
      if (!element) continue;

      queued.add(entry.id);
      candidates.push({ entry, text, element, resolved: false });
    }

    if (candidates.length === 0) return;

    // Every represented entry is spent now: a re-commit cannot tag it again.
    for (const candidate of candidates) {
      const id = candidate.entry.id;
      taggedEntryIds.current.add(id);
      pending.current.set(id, candidate);
    }

    const show = (candidates: TagCandidate[], speed: number) => {
      const replaced = new Set(candidates.map(({ entry }) => entry.id));
      const existing = tagsRef.current.filter(tag => !replaced.has(tag.entryId));
      const lifetimeMs = TAG_LIFE_MS * speed;
      const now = performance.now();
      // Reuse a slot only after its tag ends. If a short viewport runs
      // out of space, queue the next tag instead of hiding it in a count.
      const slots = new Map<HTMLElement, number[]>();
      for (const tag of existing) {
        const ends = slots.get(tag.anchor) ?? [];
        ends[tag.depth] = Math.max(ends[tag.depth] ?? 0, tag.endsAt);
        slots.set(tag.anchor, ends);
      }

      const created: TriggerTag[] = [];

      // Positions are relative to the layer's own fixed box. In the game that box
      // is the paint-contained board column; in the gallery it is the window.
      const rootRect = rootRef.current?.getBoundingClientRect();
      const frame: Frame =
        rootRect && rootRect.width > 0 && rootRect.height > 0
          ? { left: rootRect.left, top: rootRect.top, width: rootRect.width, height: rootRect.height }
          : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };

      for (const candidate of candidates) {
        const rect = candidate.element.getBoundingClientRect();
        const first = placement(rect, 0, frame);
        const room = first.rise === 1 ? first.top - 4 : frame.height - first.top - TAG_HEIGHT_PX - 4;
        const count = 1 + Math.max(0, Math.floor(room / (TAG_HEIGHT_PX + TAG_GAP_PX)));
        const ends = slots.get(candidate.element) ?? [];
        const earliest = now + created.length * TAG_STAGGER_MS * speed;
        let depth = 0;
        for (let i = 0; i < count; i++) {
          if ((ends[i] ?? 0) <= earliest) { depth = i; break; }
          if (ends[i] < ends[depth]) depth = i;
        }
        const startsAt = Math.max(earliest, ends[depth] ?? 0);
        ends[depth] = startsAt + lifetimeMs;
        slots.set(candidate.element, ends);
        const { left, top, width, rise } = depth === 0 ? first : placement(rect, depth, frame);
        const tag: TriggerTag = {
          key: `tag-${generation}-${++tagKeySeed.current}`,
          entryId: candidate.entry.id,
          anchor: candidate.element,
          depth,
          text: candidate.text,
          left,
          top,
          width,
          delayMs: startsAt - now,
          lifetimeMs,
          rise,
          endsAt: startsAt + lifetimeMs,
        };
        created.push(tag);
        scheduleRemoval(tag.key, tag.delayMs + lifetimeMs);
        const outline = outlineCard(candidate.element, tag.delayMs, lifetimeMs, speed);
        if (outline) {
          // Only unfinished outlines are held, so a departed card can be freed.
          outlines.current.add(outline);
          const release = () => outlines.current.delete(outline);
          outline.onfinish = release;
          outline.oncancel = release;
        }
      }

      publish([...existing, ...created]);
    };

    // A tag speaks for a card on the table, so it waits for the card to land.
    const find = () => candidates.map((candidate) => findSourceCard(candidate.entry.source_id));
    const cancel = whenCardsSettle(find, () => {
      waits.current.delete(cancel);
      // The game may have moved on during the wait, so everything is asked again.
      const prefs = usePreferencesStore.getState();
      const speedNow = prefs.animationSpeedMultiplier * prefs.pacingMultipliers.effects;
      const now = useGameStore.getState().gameState;
      const landed = find();
      const present = candidates.flatMap((candidate, index): TagCandidate[] => {
        const { id, source_id } = candidate.entry;
        if (pending.current.get(id) !== candidate) return [];
        pending.current.delete(id);
        const element = landed[index];
        const stands =
          now?.objects[String(source_id)]?.zone === "Battlefield"
          && (now.stack.some((entry) => entry.id === id) || candidate.resolved);
        return element && stands ? [{ ...candidate, element }] : [];
      });
      if (present.length && speedNow > 0 && document.visibilityState !== "hidden") show(present, speedNow);
    });
    waits.current.add(cancel);
  }, [events, generation, rewindCount, publish, scheduleRemoval, clearAll]);

  useEffect(
    () => () => {
      for (const timer of timers.current) window.clearTimeout(timer);
      timers.current.clear();
      cancelPendingAndOutlines();
    },
    [cancelPendingAndOutlines],
  );

  return (
    <div
      ref={rootRef}
      data-trigger-tag-layer
      data-arrow-overlay=""
      aria-hidden
      className={`pointer-events-none fixed inset-0 ${GAME_Z_LAYER.boardChoiceGrid}`}
    >
      {tags.map((tag) => {
        const anchor = liveRects.get(tag.key);
        const frame = liveRects.get("layer") ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
        const at = anchor ? placement(anchor, tag.depth, frame) : tag;
        return (
        <motion.div
          key={tag.key}
          data-trigger-tag={String(tag.entryId)}
          className="pointer-events-none absolute line-clamp-2 rounded-[7px] border border-[#f2c14e] bg-[#2a2210] px-1.5 py-[5px] text-center text-xs font-semibold leading-[15px] text-[#ffe9b0] shadow-lg"
          style={{
            left: at.left,
            top: at.top,
            width: at.width,
            maxHeight: TAG_HEIGHT_PX,
            overflow: "hidden",
          }}
          // Rises out of its card, holds, then drifts on and fades.
          initial={{ opacity: 0 }}
          animate={
            reducedMotion
              ? { opacity: [0, 1, 1, 0] }
              : {
                  opacity: [0, 1, 1, 0],
                  y: [TAG_RISE_PX * tag.rise, 0, 0, -TAG_DRIFT_PX * tag.rise],
                  scale: [0.7, 1, 1, 1],
                }
          }
          transition={{
            duration: tag.lifetimeMs / 1000,
            times: [0, TAG_ARRIVED, TAG_LEAVING, 1],
            ease: "linear",
            delay: tag.delayMs / 1000,
          }}
        >
          <RichLabel text={tag.text} size="xs" />

        </motion.div>
        );
      })}
    </div>
  );
}
