import type { ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";

import type { WaitingReasonId } from "../../game/waitingForRegistry.ts";
import { usePlayerId } from "../../hooks/usePlayerId.ts";
import { usePriorityAttentionClass } from "../../hooks/usePriorityAttention.ts";
import { useSeatColor } from "../../hooks/useSeatColor.ts";
import { useStateDisplay } from "../../hooks/useStateDisplay.ts";
import { useTurnStatus } from "../../hooks/useTurnStatus.ts";
import type { DecisionId } from "../../viewmodel/stateDisplay.ts";
import { joinSeatNames } from "../../viewmodel/seatList.ts";
import { getOpponentDisplayName } from "../../stores/multiplayerStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { GameplayTooltip } from "../ui/GameplayTooltip.tsx";

/**
 * Persistent one-line "who has priority / why" narration. Fills the gap where
 * the action rail goes quiet because the local player is waiting on someone
 * else — the engine knows exactly who and why; this just renders it.
 *
 * Reads the single `useTurnStatus()` authority. Framing is driven by
 * `canIActNow` (spectator- and turn-control-safe), never by a raw seat compare,
 * so spectators and Mindslaver-controlled turns get correct copy. Rendered as
 * an `aria-live` status region so the changing state is announced.
 *
 * `compact` (short landscape screens) shows only a colored dot and the name of
 * whoever holds the decision, so the action rail fits beside the player HUD.
 */
export function TurnStatusLine({
  compact = false,
  variant = "row",
}: {
  compact?: boolean;
  /** `panel` is layout B's message block: full width of the corner column,
   *  sentence wrapped to at most two lines. `row` is the pill beside the chips. */
  variant?: "row" | "panel";
} = {}) {
  const { t, i18n } = useTranslation("game");
  const { canIActNow, reason } = useTurnStatus();
  const display = useStateDisplay();
  const localPlayerId = usePlayerId();
  const waitingSeatId = display.actors[0] ?? null;
  // Hook must run unconditionally (before the early return). Resolves NEUTRAL
  // for a null seat, which is never rendered thanks to the guard below.
  const waitingSeatColor = useSeatColor(waitingSeatId);
  const attentionClass = usePriorityAttentionClass(canIActNow);
  const pulseBorder = usePreferencesStore((s) => s.priorityAlertVisual);
  const mine = display.mine;
  // CR 103.5: mulligan/bottom prompts list every seat that still owes a
  // decision, so a table with several of them is narrated as several, not as
  // the first. A shared prompt keeps its amber treatment regardless of whether
  // the local seat is one of them.
  const shared = display.actors.length > 1;
  // The pill's own chrome follows the shared ordinary-priority pause: a quick
  // automatic pass must not flash a green (or shared amber) pill, and an armed
  // auto-pass's pill waits with its amber light. The sentence below still names
  // the live decision at once. Real decisions are lit now.
  const pauseGated = display.status.kind === "priority"
    || display.status.kind === "autoPass";
  const priorityChromeLit = !pauseGated || display.priorityPauseLit;
  const chromeMine = mine && priorityChromeLit;
  const chromeShared = shared && priorityChromeLit;
  const actorNames = display.actors.map(getOpponentDisplayName);
  const remoteNames = display.actors
    .filter((seat) => seat !== localPlayerId)
    .map(getOpponentDisplayName);
  const actorList = joinSeatNames(actorNames, i18n.language);
  const remoteList = joinSeatNames(remoteNames, i18n.language);

  // Nothing pending to narrate (between turns, mid-animation, game over).
  // A Physical Contest has no submitting seat but does have a status; every
  // other status needs an actor to name.
  if (display.status.kind === "none") return null;
  if (display.status.kind !== "contest" && waitingSeatId == null) return null;
  // The consent dialog is the prompt; it is not a priority window, and its
  // representative need not be the seat that answers (CR 723.5), which the
  // client is not told. Narrating a seat here would name the wrong player.
  if (display.status.kind === "resolveAllConsent") return null;

  const reasonText = reason ? t(`status.reason.${reason.id}`, reason.params) : "";
  const decisionText = (decision: DecisionId, form: "you" | "seat") =>
    t(`stateDisplay.decision.${decision}.${form}`);
  const playerName = waitingSeatId == null ? "" : getOpponentDisplayName(waitingSeatId);
  // The sentence names every pending seat when several owe the decision; a
  // single waiter keeps the existing exact copy.
  const namedWaiters = shared ? actorList : playerName;

  // Your decision reads as a positive prompt and carries a border for the whole
  // time the decision is yours — an ordinary priority window only after the
  // shared pause, a real decision at once — independent of the timed attention
  // cue; the border pulses while the Glow preference is on and is static with it
  // off or under reduced motion. Waiting on someone else reads as a muted,
  // patient state. The controller's pending alert adds a CSS-only
  // ring/glow, stronger after escalation, when visual alerts are enabled.
  // Reduced motion keeps the ring static. Other seats retain their identity
  // color in the name, inside <Trans> so localization can reorder the sentence.
  const tone = chromeShared
    ? "border-amber-300/45 bg-amber-950/60 text-amber-50"
    : chromeMine
      ? "border-emerald-400/40 bg-emerald-950/70 text-emerald-50"
      : "border-white/12 bg-slate-950/75 text-slate-200";
  const turnBorderClass = chromeMine && !shared
    ? `priority-turn-border${pulseBorder ? " priority-turn-border-pulse" : ""}`
    : "";

  // The pill carries WHO holds the pending decision; a small icon badge overlapping
  // its corner carries WHAT that decision is (attack / block / target / pay / …),
  // so the "who + what" reads at a glance without a long sentence. The badge
  // supersedes the old leading dot — it owns the seat-color tint
  // AND the reason glyph in one mark. The full sentence still lives in the
  // hover/focus tooltip (reusing the pre-existing verbose `*Reason` strings — no new
  // i18n keys), which only mounts when a reason exists. `group`/`relative` are
  // required for GameplayTooltip's CSS `group-hover` + the badge's absolute anchor,
  // so the pill can no longer be `pointer-events-none` — fine, it lives in the
  // interactive action rail, not over the board.
  const badgeTone = chromeShared
    ? "border-amber-300/60 bg-amber-400 text-amber-950"
    : chromeMine
      ? "border-emerald-300/50 bg-emerald-400 text-emerald-950"
      : "border-white/20 bg-slate-900/95";

  const status = display.status;
  let statusSentence: ReactNode = null;
  if (status.kind === "priority") {
    statusSentence = mine ? t("status.yourPriority") : (
      <Trans
        t={t}
        i18nKey="stateDisplay.status.playerPriority"
        values={{ player: namedWaiters }}
        components={{ player: <span style={{ color: shared ? undefined : waitingSeatColor }} /> }}
      />
    );
  } else if (status.kind === "decision") {
    statusSentence = mine ? decisionText(status.decision, "you") : (
      <Trans
        t={t}
        i18nKey="stateDisplay.status.playerDecision"
        values={{ player: namedWaiters, decision: decisionText(status.decision, "seat") }}
        components={{ player: <span style={{ color: shared ? undefined : waitingSeatColor }} /> }}
      />
    );
  } else if (status.kind === "mulligan") {
    statusSentence = mine
      ? shared
        ? t("stateDisplay.status.openingHandsOthers", { players: remoteList })
        : t("stateDisplay.status.openingHands")
      : (
        <Trans
          t={t}
          i18nKey="stateDisplay.status.playerDecision"
          values={{ player: namedWaiters, decision: decisionText("mulligan", "seat") }}
          components={{ player: <span style={{ color: shared ? undefined : waitingSeatColor }} /> }}
        />
      );
  } else if (status.kind === "bottomCards") {
    statusSentence = mine
      ? shared
        ? t("stateDisplay.status.bottomCardsOthers", {
            count: status.count,
            players: remoteList,
          })
        : t("stateDisplay.status.bottomCards", { count: status.count })
      : (
        <Trans
          t={t}
          i18nKey="stateDisplay.status.playerDecision"
          values={{ player: namedWaiters, decision: decisionText("bottomCards", "seat") }}
          components={{ player: <span style={{ color: shared ? undefined : waitingSeatColor }} /> }}
        />
      );
  } else if (status.kind === "autoPass") {
    const autoKey = status.autoPass === "myNextTurn"
      ? "passingUntilYourNextTurn"
      : status.autoPass === "stackResolving"
        ? "passingWhileStackResolves"
        : "passingUntilNextTurn";
    statusSentence = t(`stateDisplay.status.${autoKey}`);
  } else if (status.kind === "matchSetup") {
    statusSentence = t(`stateDisplay.status.${status.setup}`);
  } else if (status.kind === "contest") {
    statusSentence = t("stateDisplay.status.contest");
  }

  const decisionTooltip = status.kind === "priority"
    ? reasonText && (mine
      ? t("status.yourPriorityReason", { reason: reasonText })
      : t("stateDisplay.status.playerPriorityReason", { player: namedWaiters, reason: reasonText }))
    : status.kind === "decision" && reasonText
      ? mine
        ? t("stateDisplay.status.yourDecisionReason", {
            decision: decisionText(status.decision, "you"),
            reason: reasonText,
          })
        : t("stateDisplay.status.playerDecisionReason", {
            player: namedWaiters,
            decision: decisionText(status.decision, "seat"),
            reason: reasonText,
          })
      : null;

  const isPanel = variant === "panel";

  return (
    <div
      role="status"
      aria-live="polite"
      className={`group relative flex ${isPanel ? "items-start" : "items-center"} rounded-[8px] border font-medium tracking-wide shadow-[0_8px_20px_rgba(15,23,42,0.38)] ${
        isPanel
          ? "min-h-[38px] w-full rounded-[10px] px-3 py-2 text-[12.5px] font-bold leading-[1.3]"
          : "game-scaled-chrome max-w-[min(22rem,calc(100vw-1.25rem))] px-2.5 py-1 text-[11px]"
      } ${compact ? "gap-1" : ""} ${tone} ${turnBorderClass} ${attentionClass} [@media(max-height:500px)]:px-2 [@media(max-height:500px)]:py-0.5 [@media(max-height:500px)]:text-[10px]`}
    >
      {compact ? (
        // The dot and the name replace the corner badge and the sentence on
        // screen; the sentence stays as screen-reader text so the live region
        // still announces the whole status.
        <>
          <span
            aria-hidden
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${chromeMine ? "bg-emerald-400" : chromeShared ? "bg-amber-300" : ""}`}
            style={chromeMine || chromeShared ? undefined : { backgroundColor: waitingSeatColor }}
          />
          <span aria-hidden className="truncate">
            {status.kind === "contest"
              ? t("stateDisplay.status.contest")
              : mine ? t("player.you") : shared ? remoteList : playerName}
          </span>
          <span className="sr-only">{statusSentence}</span>
        </>
      ) : (
        <>
          <span
            aria-hidden
            className={`pointer-events-none absolute -left-1 -top-1 z-10 flex h-4 w-4 items-center justify-center rounded-[5px] border shadow-[0_2px_6px_rgba(0,0,0,0.45)] ${badgeTone}`}
            style={mine || shared ? undefined : { color: waitingSeatColor, borderColor: `${waitingSeatColor}99` }}
          >
            <ReasonIcon reasonId={reason?.id} />
          </span>
          <span className={isPanel ? "line-clamp-2 min-w-0 whitespace-normal break-words" : "truncate"}>{statusSentence}</span>
        </>
      )}
      {decisionTooltip && (
        <GameplayTooltip className="w-56" touch="toggle">
          {decisionTooltip}
        </GameplayTooltip>
      )}
    </div>
  );
}

/**
 * Glyphs for the overlap badge, keyed by the `status.reason.*` suffix. Each is a
 * stroke-based 16-viewBox fragment (matching the app's inline-SVG convention) so
 * it inherits the badge's `currentColor` tint. The map groups reasons that share
 * a visual (all priority windows → hourglass; both trigger/stack decisions →
 * layers); anything unmapped falls back to the hourglass, mirroring
 * `waitingForReason`'s own graceful default so a new engine variant degrades to a
 * generic "waiting" mark rather than a blank badge.
 */
const REASON_ICON_PATHS: Record<string, ReactNode> = {
  // Sword — declaring attackers / combat priority.
  declareAttackers: (
    <>
      <path d="M13.5 2.5 L6.5 9.5" />
      <path d="M4 12 L7 9" />
      <path d="M2.5 13.5 L4.2 11.8" />
    </>
  ),
  // Shield — declaring blockers.
  declareBlockers: <path d="M8 2 L13 4 V8 C13 11 8 14 8 14 C8 14 3 11 3 8 V4 Z" />,
  // Flame — assigning combat damage.
  assigningDamage: (
    <path d="M8 2 C10 5 11 6.2 11 9 A3 3 0 0 1 5 9 C5 7.6 5.6 6.8 6.4 6 C6.6 7.4 7.4 7.6 8 6.8 C8.4 5.4 8 3.4 8 2 Z" />
  ),
  // Crosshair — choosing targets.
  choosingTargets: (
    <>
      <circle cx="8" cy="8" r="4.5" />
      <path d="M8 1 V3.5 M8 12.5 V15 M1 8 H3.5 M12.5 8 H15" />
      <circle cx="8" cy="8" r="0.9" fill="currentColor" stroke="none" />
    </>
  ),
  // Droplet — paying a cost.
  payingCost: <path d="M8 2 C8 2 4 7 4 10 A4 4 0 0 0 12 10 C12 7 8 2 8 2 Z" />,
  // Circular arrow — mulligan.
  mulligan: (
    <>
      <path d="M12.5 6 A5 5 0 1 0 13 9.5" />
      <path d="M12.5 2.5 V6 H9" />
    </>
  ),
  // Card with a down arrow — discarding.
  discarding: (
    <>
      <rect x="4.5" y="2.5" width="7" height="7.5" rx="1" />
      <path d="M8 11.5 V14.5 M6.5 13 L8 14.5 L9.5 13" />
    </>
  ),
  // Stacked layers — ordering triggers / responding to the stack.
  orderingTriggers: (
    <>
      <path d="M8 2 L14 5 L8 8 L2 5 Z" />
      <path d="M2 8 L8 11 L14 8" />
      <path d="M2 11 L8 14 L14 11" />
    </>
  ),
  // Hourglass — generic priority windows / thinking.
  priority: (
    <path d="M4 2 H12 M4 14 H12 M4.5 2 C4.5 5 8 7 8 8 C8 9 4.5 11 4.5 14 M11.5 2 C11.5 5 8 7 8 8 C8 9 11.5 11 11.5 14" />
  ),
};

// Reasons that share a glyph with a canonical key above.
REASON_ICON_PATHS.priorityCombat = REASON_ICON_PATHS.declareAttackers;
REASON_ICON_PATHS.respondingToStack = REASON_ICON_PATHS.orderingTriggers;
REASON_ICON_PATHS.priorityMain = REASON_ICON_PATHS.priority;
REASON_ICON_PATHS.thinking = REASON_ICON_PATHS.priority;

/** Reason glyph for the overlap badge. Looks up the shared path set by reason
 *  id; unmapped or absent reasons fall back to the generic hourglass. Purely
 *  decorative — the words live in the tooltip. */
function ReasonIcon({ reasonId }: { reasonId?: WaitingReasonId }) {
  const name = reasonId ?? "";
  const glyph = REASON_ICON_PATHS[name] ?? REASON_ICON_PATHS.priority;
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className="h-2.5 w-2.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {glyph}
    </svg>
  );
}
