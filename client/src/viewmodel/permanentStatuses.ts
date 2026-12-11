import type { GameObject } from "../adapter/types";

/** The statuses a permanent can carry as a marker, in display order. */
export type PermanentStatusKey =
  | "goaded"
  | "suspected"
  | "solved"
  | "case"
  | "phased"
  | "ring"
  | "unblockable"
  | "paired"
  | "level";

/**
 * Engine fields only. States the card already shows (tapped, face down,
 * transformed, summoning sickness, token/copy) get no second marker. The
 * ring-bearer and can't-be-blocked flags are engine-derived and passed in.
 */
export function permanentStatusKeys(
  object: GameObject,
  flags: { ringBearer?: boolean; cantBeBlocked?: boolean } = {},
): PermanentStatusKey[] {
  const keys: PermanentStatusKey[] = [];
  // CR 708.2: a face-down permanent has no characteristics, so it is neither a
  // Case nor a Class and shows neither marker, whatever the object retains.
  const hasPrintedState = !object.face_down;
  if (object.goaded_by?.length) keys.push("goaded");
  if (object.is_suspected) keys.push("suspected");
  if (hasPrintedState && object.case_state) keys.push(object.case_state.is_solved ? "solved" : "case");
  if (object.phase_status?.status === "PhasedOut") keys.push("phased");
  if (flags.ringBearer) keys.push("ring");
  if (flags.cantBeBlocked) keys.push("unblockable");
  if (object.paired_with != null) keys.push("paired");
  if (hasPrintedState && object.class_level != null) keys.push("level");
  return keys;
}
