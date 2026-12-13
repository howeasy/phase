import type { PhasePresentation, StatusPresentation } from "../flexlayout/chromeLayout.ts";
import { MobilePhaseChip } from "../controls/MobilePhaseChip.tsx";
import { PriorityModeChip } from "../controls/PriorityModeChip.tsx";
import { HandBadge } from "../hand/HandBadge.tsx";
import { DayNightBadge } from "../hud/HudBadges.tsx";
import { TurnStatusLine } from "../hud/TurnStatusLine.tsx";
import { MayTriggerAutoChoiceList } from "./MayTriggerAutoChoiceList.tsx";
import { PriorityYieldList } from "./PriorityYieldList.tsx";

/** Wrap inside the allocated dock. Portrait renders these chips on the left. */
export function ActionRailStatusRow({
  statusPresentation, phasePresentation, showMode,
}: {
  statusPresentation: StatusPresentation;
  phasePresentation: PhasePresentation;
  showMode: boolean;
}) {
  if (statusPresentation === "portrait") return <div data-tap-through className="w-full"><TurnStatusLine /></div>;
  const compact = statusPresentation === "compact";
  const chip = phasePresentation === "chip" || phasePresentation === "chip-combat";

  return (
    <div
      data-testid="action-rail-status-row"
      data-tap-through
      // Compact chips keep their natural width (`shrink-0`): a line that cannot
      // hold a chip wraps it upward rather than squeezing it.
      className={`flex max-w-full flex-row items-center justify-end gap-1.5 ${compact ? "flex-wrap-reverse [&>*]:shrink-0" : "flex-wrap"}`}
    >
      {chip && (compact ? (
        <>
          <MobilePhaseChip compact />
          {showMode && <PriorityModeChip />}
        </>
      ) : (
        <div data-tap-through className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          <MobilePhaseChip compact />
          {showMode && <PriorityModeChip />}
        </div>
      ))}
      {/* One width on the desktop, so a longer name moves no chip. */}
      <TurnStatusLine compact={compact} className={compact ? undefined : "lg:w-[8.5rem] lg:justify-center"} />
      <HandBadge compact={compact} />
      <DayNightBadge />
      {/* CR 117.3d: standing priority-yield summary chip, beside the
          auto-choice chip (self-hides when no yields stand). */}
      <PriorityYieldList />
      {/* CR 603.5: standing "don't ask again" auto-choice summary chip,
          beside the priority-yield chip (self-hides when none stand). */}
      <MayTriggerAutoChoiceList />
    </div>
  );
}
