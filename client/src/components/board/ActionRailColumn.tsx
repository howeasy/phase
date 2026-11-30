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
 * GamePage reserves the rendered column and its dock in board coordinates.
 * Children wider than the toolbar (notably partners) count at widget scale.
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
      className="flex w-[300px] max-w-full flex-none flex-col items-end gap-2"
    >
      <CommandDock playerId={playerId} isMirrored={false} splitOverview={splitOverview} />
      <ActionRailStatusRow playerHud={playerHud} hideTurnStatus />
      <TurnStatusLine variant="panel" />
      <PriorityControl className="w-full" />
      <ActionButton />
    </div>
  );
}
