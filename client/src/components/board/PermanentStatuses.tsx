import { useTranslation } from "react-i18next";

import type { GameObject } from "../../adapter/types";
import { MarkerDetails } from "./MarkerDetails";

interface PermanentStatusesProps {
  object: GameObject;
  ringBearer?: boolean;
  cantBeBlocked?: boolean;
}

const STATUS_PATHS = {
  goaded: "M3 21 18 6M11 6h7v7M3 3l5 5M16 16l5 5",
  suspected: "M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16M16 16l6 6M10 6v5m0 3h.01",
  solved: "M3 3h18v18H3ZM7 12l4 4 7-9",
  case: "M3 6h18v16H3ZM8 6V2h8v4M3 12h18",
  phased: "M4 3h5m6 0h5v5m0 7v6h-5m-6 0H4v-6M4 9V6M10 8h4v8h-4",
  ring: "M12 3a7 9 0 1 0 0 18 7 9 0 0 0 0-18M12 7a3 5 0 1 0 0 10 3 5 0 0 0 0-10",
  unblockable: "M2 12h20m-6-6 6 6-6 6M8 2v5m0 10v5",
  paired: "M9 5H3v9h6M15 10h6v9h-6M7 12h10",
  level: "M3 21h6v-6h6V9h6M13 3h8v8",
} as const;

/** Engine fields only. States the card already shows (tapped, face down,
 * transformed, summoning sickness, token/copy) get no second marker. */
export function PermanentStatuses({ object, ringBearer, cantBeBlocked }: PermanentStatusesProps) {
  const { t } = useTranslation("game");
  const statuses: { key: keyof typeof STATUS_PATHS; name: string; detail?: string }[] = [];
  if (object.goaded_by?.length) statuses.push({ key: "goaded", name: t("markers.goaded"), detail: t("markers.goadedBy", { players: object.goaded_by.join(", ") }) });
  if (object.is_suspected) statuses.push({ key: "suspected", name: t("markers.suspected") });
  if (object.case_state) statuses.push({ key: object.case_state.is_solved ? "solved" : "case", name: t(object.case_state.is_solved ? "markers.solved" : "markers.unsolved") });
  if (object.phase_status?.status === "PhasedOut") statuses.push({ key: "phased", name: t("markers.phasedOut") });
  if (ringBearer) statuses.push({ key: "ring", name: t("markers.ringBearer") });
  if (cantBeBlocked) statuses.push({ key: "unblockable", name: t("markers.unblockable") });
  if (object.paired_with != null) statuses.push({ key: "paired", name: t("markers.paired"), detail: String(object.paired_with) });
  if (object.class_level != null) statuses.push({ key: "level", name: t("markers.classLevel", { level: object.class_level }) });
  if (statuses.length === 0) return null;
  const shown = statuses.length > 3 ? statuses.slice(0, 2) : statuses;
  const icon = (key: keyof typeof STATUS_PATHS) => <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[1em] w-[1em] shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={STATUS_PATHS[key]} /></svg>;
  return (
    <MarkerDetails
      label={t("markers.statuses")}
      className="absolute inset-x-0 top-full z-40 mt-0.5 flex min-w-0 items-center justify-center gap-0.5 text-[clamp(9px,0.65em,11px)]"
      details={<ul className="m-0 grid list-none gap-2 p-0">{statuses.map((status) => <li key={status.key} className="flex items-start gap-2">{icon(status.key)}<span className="min-w-0 break-words">{status.name}{status.detail && <span className="block text-slate-300">{status.detail}</span>}</span></li>)}</ul>}
    >
      {shown.map((status) => <span key={status.key} data-permanent-status={status.key} className="inline-flex min-w-0 items-center gap-0.5 rounded-full border border-amber-300/80 bg-slate-950 px-1 py-px leading-none text-amber-100">{icon(status.key)}<span className="truncate">{status.name}</span></span>)}
      {statuses.length > shown.length && <span className="rounded-full border border-slate-400 bg-slate-950 px-1 text-slate-100">+{statuses.length - shown.length}</span>}
    </MarkerDetails>
  );
}
