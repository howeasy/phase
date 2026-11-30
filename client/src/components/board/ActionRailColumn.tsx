import type { PlayerId } from "../../adapter/types.ts";
import { PriorityControl } from "../controls/PriorityControl.tsx";
import { CommandDock } from "../zone/CommandDock.tsx";
import { TurnStatusLine } from "../hud/TurnStatusLine.tsx";
import { ActionButton } from "./ActionButton.tsx";
import { ActionRailStatusRow } from "./ActionRailStatusRow.tsx";

/**
 * Layout B ("Buttons first"): the desktop corner holds the whole bottom-right
 * stack and nothing floats over anything else. Combat steps are not here; they
 * live with the other phase groups above the plate (`PlayerHud`).
 *
 * One 300px column, top to bottom, matching the mock-up's order:
 *   command zone cards
 *   tool bar (hand, day/night, compact yields, then "more" for the
 *   standing auto-choices — one row, never wrapped)
 *   message panel (`TurnStatusLine variant="panel"`, at most two lines)
 *   Priority control (four modes inline, with the selected mode's explanation)
 *   secondary buttons (one equal-width 32px row)
 *   primary button (56px, last row of `ActionButton`'s panel)
 * Tips and nudges are rendered by the page directly above this column.
 *
 * The dock keeps its existing card-size context. Only the fixed-metric
 * controls zoom. The parent and the hand reserve use the same layout width.
 */
export function ActionRailColumn({
  playerHud,
  playerId,
  splitOverview = false,
}: {
  playerHud: HTMLElement | null;
  playerId: PlayerId;
  splitOverview?: boolean;
}) {
  return (
    <div
      data-testid="action-rail-column"
      className="flex w-[var(--rail-layout-width)] max-w-full flex-none flex-col items-end gap-[calc(0.5rem*var(--screen-scale))]"
    >
      <CommandDock playerId={playerId} isMirrored={false} splitOverview={splitOverview} />
      <div data-corner-controls="" className="game-scaled-chrome flex w-full flex-col items-end gap-2">
        <ActionRailStatusRow playerHud={playerHud} hideTurnStatus />
        <TurnStatusLine variant="panel" />
        <PriorityControl className="w-full" />
        <ActionButton />
      </div>
    </div>
  );
}
