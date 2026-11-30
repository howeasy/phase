import { faceImages, permanentSurface, posedRect, turnedOffset } from "../../components/animation/cardVfx/cardAnchors";
import { useGameStore } from "../../stores/gameStore";
import { useAnimationStore } from "../../stores/animationStore";
import { visiblePreEventSnapshot } from "../choreography/snapshots";
import { boardWipeIds, COUNTER_DROP_MS, COUNTER_FLOAT_MS, COUNTER_LAND_MS, COUNTER_LEAD_MS, WIPE_BREAK_MS, wipeDelayMs } from "../markerTiming";
import { formatCounterType } from "../../viewmodel/cardProps";
import type { StepEffect } from "../types";
import { releaseFlightVeilOnCommit } from "./flightVeilHold";
import type { CardRect, ChoreographyContext } from "./types";

function counterLabel(type: string, count: number, added: boolean): string {
  const change = added ? count : -count;
  const signed = (n: number) => n < 0 ? `−${-n}` : `+${n}`;
  const kind = formatCounterType(type);
  if (kind === "+1/+1") return `${signed(change)}/${signed(change)}`;
  if (kind === "-1/-1") return `${signed(-change)}/${signed(-change)}`;
  return `${signed(change)} ${kind}`;
}

/** A display-only copy, never a second interactive card or object-id anchor. */
export function cardSurfaceCopy(source: HTMLElement | null, rect: CardRect, name: string | null): HTMLElement {
  const copy = document.createElement("div");
  copy.ariaHidden = "true";
  copy.inert = true;
  Object.assign(copy.style, {
    position: "fixed", left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px`,
    rotate: `${rect.angleDeg ?? 0}deg`,
    zIndex: "64", pointerEvents: "none", overflow: "hidden", borderRadius: "6px", background: "#27272a", color: "white",
    display: "grid", placeItems: "center", textAlign: "center",
  });
  const art = source && faceImages(source)[0];
  if (art && art.src) {
    const image = document.createElement("img");
    image.alt = "";
    image.src = art.currentSrc || art.src;
    Object.assign(image.style, { width: "100%", height: "100%", objectFit: "cover" });
    copy.append(image);
  } else {
    const label = document.createElement("span");
    label.textContent = name;
    label.style.rotate = `${-(rect.angleDeg ?? 0)}deg`;
    copy.append(label);
  }
  document.body.append(copy);
  return copy;
}

function cueLabel(rect: CardRect, text: string, chip: boolean): HTMLElement {
  const label = document.createElement("span");
  label.ariaHidden = "true";
  label.textContent = text;
  const offset = turnedOffset(chip ? rect.width / 2 - 23 : 0,
    chip ? rect.width * .24 + 15 - rect.height / 2 : -rect.height * .1, rect.angleDeg ?? 0);
  Object.assign(label.style, {
    position: "fixed", left: `${rect.x + rect.width / 2 + offset.x}px`, top: `${rect.y + rect.height / 2 + offset.y}px`,
    translate: "-50% -50%", zIndex: "66", pointerEvents: "none", whiteSpace: "nowrap", fontWeight: "bold",
    fontSize: chip ? "14px" : "24px", color: chip ? "white" : "#4ade80", textShadow: "0 0 5px black, 0 2px 8px black",
    ...(chip ? { display: "grid", placeItems: "center", minWidth: "30px", height: "30px", background: "#14532d", border: "2px solid #4ade80", borderRadius: "50%" } : {}),
  });
  document.body.append(label);
  return label;
}

type MomentContext = Pick<ChoreographyContext, "pace" | "reduceMotion" | "snapshotSeq"> & {
  classic: Pick<ChoreographyContext["classic"], "objectRect" | "playerHudRect" | "scheduleStepTimeout">;
};

/** Both renderers use the same surface cues. A grouped member has its own
 * break, not a second animation fighting over the representative's opacity. */
export function presentBoardMoments(effects: readonly StepEffect[], ctx: MomentContext) {
  const handled = new Set<StepEffect>();
  const nodes: HTMLElement[] = [];
  const animations: Animation[] = [];
  const run = (el: HTMLElement, frames: Keyframe[], ms: number, scale: number, delay = 0, easing = "ease-out", fill: FillMode = "none") => {
    if (typeof el.animate === "function") animations.push(el.animate(frames, { duration: ms * scale, delay: delay * scale, easing, fill }));
  };
  const measuredBounds = (id: number, surface: HTMLElement | null) => {
    const measured = surface?.getBoundingClientRect() ?? ctx.classic.objectRect(id);
    return measured?.width && measured.height ? measured : null;
  };
  const seatBounds = (id: number) => {
    const owner = useGameStore.getState().gameState?.objects[id]?.controller ?? useAnimationStore.getState().animationNewState?.objects[id]?.controller;
    return owner === undefined ? null : ctx.classic.playerHudRect(owner);
  };
  const wipeCueBounds = (id: number) => {
    const seat = seatBounds(id);
    const size = 10;
    return {
      x: seat ? seat.x + (seat.width - size) / 2 : (innerWidth - size) / 2,
      y: seat ? (seat.y < innerHeight / 2 ? seat.bottom + 4 : seat.top - size - 4) : innerHeight / 2,
      width: size, height: size,
    };
  };
  const wipe = boardWipeIds(effects);
  const destroyed = new Set(wipe);
  if (wipe.length > 1) {
    const members = wipe.map(id => {
      const surface = permanentSurface(id);
      const measured = measuredBounds(id, surface);
      return { id, surface, measured, rect: measured ?? wipeCueBounds(id) };
    }).sort((a, b) => (a.rect.x + a.rect.width / 2) - (b.rect.x + b.rect.width / 2));
    const last = new Map(members.map(({ surface, id }) => [surface, id]));
    // Category pacing 0 disables the cue; global speed 0 still presents its
    // zero-duration Classic equivalent, just like a directly queued cast.
    const wipePacing = effects.find(e => e.event.type === "CreatureDestroyed")?.pacing ?? 1;
    const scale = ctx.pace * wipePacing;
    members.forEach(({ id, surface, measured, rect }, i) => {
      if (!(wipePacing > 0)) return;
      ctx.classic.scheduleStepTimeout(() => {
        const copy = cardSurfaceCopy(surface, posedRect(rect, surface), measured ? visiblePreEventSnapshot(id)?.cardName ?? null : null);
        if (!measured) copy.style.background = "#fda4af";
        nodes.push(copy);
        const rep = surface?.dataset.permanentCard;
        if (rep && last.get(surface) === id && (surface?.dataset.groupedIds ?? rep).split(/\s+/).every(member => destroyed.has(Number(member)))) {
          if (ctx.snapshotSeq > 0) {
            useAnimationStore.getState().veilFlight(Number(rep));
            releaseFlightVeilOnCommit(Number(rep), ctx.snapshotSeq);
          } else useAnimationStore.getState().veilObjects([Number(rep)]);
        }
        if (ctx.reduceMotion || !(scale > 0)) {
          copy.style.filter = "grayscale(1)";
          copy.style.outline = "2px solid #fda4af";
        } else run(copy, [
          { opacity: 1, transform: "none", filter: "none" },
          { opacity: 1, transform: "scale(1.07) rotate(-2deg)", filter: "brightness(2.2)", offset: .3 },
          { opacity: 0, transform: measured ? "scale(.55) rotate(9deg) translateY(30px)" : "scale(.55)", filter: "grayscale(1)" },
        ], WIPE_BREAK_MS, scale, 0, "linear", "forwards");
        ctx.classic.scheduleStepTimeout(() => copy.remove(), WIPE_BREAK_MS * scale);
      }, wipeDelayMs(i) * scale);
    });
  }
  for (const effect of effects) {
    const { event } = effect;
    if (wipe.length > 1 && (event.type === "CreatureDestroyed" || (event.type === "ZoneChanged" && event.data.from === "Battlefield" && event.data.to === "Graveyard")) && destroyed.has(event.data.object_id)) handled.add(effect);
    if (event.type !== "CounterAdded" && event.type !== "CounterRemoved") continue;
    handled.add(effect);
    const scale = ctx.pace * (effect.pacing ?? 1);
    if (!((effect.pacing ?? 1) > 0)) continue;
    const { object_id, count, counter_type } = event.data;
    const card = permanentSurface(object_id);
    const measured = measuredBounds(object_id, card);
    const seat = measured ? null : seatBounds(object_id);
    const rect = measured ?? {
      x: (seat ? seat.x + seat.width / 2 : innerWidth / 2) - 32,
      y: (seat ? seat.y + seat.height / 2 : innerHeight / 2) - 44,
      width: 64, height: 88,
    };
    const added = event.type === "CounterAdded";
    const label = counterLabel(counter_type, count, added);
    const box = posedRect(rect, card);
    const chip = cueLabel(box, `${added ? "+" : "−"}${count}`, true);
    const float = cueLabel(box, label, false);
    nodes.push(chip, float);
    if (label.startsWith("−")) float.style.color = "#fda4af";
    if (ctx.reduceMotion || !(scale > 0)) continue;
    const raised = { transform: "translateY(-70px) scale(1.8)", opacity: 0 };
    const landed = { transform: "translateY(0) scale(1)", opacity: 1 };
    run(chip, added ? [raised, landed] : [landed, raised], COUNTER_DROP_MS, scale, COUNTER_LEAD_MS, "cubic-bezier(.4,0,1,1)", "both");
    if (card) run(card, [{ scale: "1" }, { scale: ".93" }, { scale: "1" }], 160, scale, COUNTER_LAND_MS, "linear");
    run(float, [{ translate: "-50% -50%", scale: ".6", opacity: 0 }, { translate: "-50% -60%", scale: "1.15", opacity: 1, offset: .2 }, { translate: "-50% -130%", scale: "1", opacity: 0 }], COUNTER_FLOAT_MS, scale, COUNTER_LAND_MS, "ease-out", "both");
  }
  return { handled, dispose() { for (const animation of animations) animation.cancel(); for (const node of nodes) node.remove(); } };
}
