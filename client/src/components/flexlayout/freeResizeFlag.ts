/** Include corner grips only in explicitly opted-in local or benchmark builds. */
export function freeResizeEnabled(): boolean {
  return import.meta.env.VITE_LAYOUT_FREE_RESIZE === "1";
}
