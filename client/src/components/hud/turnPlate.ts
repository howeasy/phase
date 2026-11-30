/** The viewer's own turn mark. A solid seat colour behind the name hid the
 *  life total, so the plate takes a deep tint of that colour with a seat-colour
 *  edge, and its text stays light. */
export function ownTurnPlateStyle(seatColor: string) {
  return {
    backgroundColor: `color-mix(in srgb, ${seatColor} 22%, #06101c)`,
    borderColor: seatColor,
    color: "#f8fafc",
    boxShadow: `inset 0 0 0 1px ${seatColor}99, 0 0 10px ${seatColor}33`,
  };
}
