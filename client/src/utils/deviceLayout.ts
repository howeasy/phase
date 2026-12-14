export type GameDeviceTier = "phone" | "tablet" | "desktop";
export type GameDeviceProfile = "desktop" | `${Exclude<GameDeviceTier, "desktop">}-${"portrait" | "landscape"}`;

// CSS pixels, independent of orientation. Keep 924px phones below 1024px
// tablets. In the draft workspace's 1200px+ desktop range, distinguish
// laptop-shaped windows (1280×800, 1366×768) from a 1366×1024 tablet.
const TABLET_EDGE = 960;
const DESKTOP_EDGE = 1200;
const LARGE_DESKTOP_EDGE = 1400;
const LAPTOP_SHORT_EDGE = 940;
const SQUARE_SHORT_EDGE = 1100;
const HYSTERESIS = 24;

export function orientGameDevice(tier: GameDeviceTier, width: number, height: number): GameDeviceProfile {
  return tier === "desktop" ? tier : `${tier}-${width > height ? "landscape" : "portrait"}`;
}

/** Only the tier is sticky. Swapping axes must always update orientation. */
export function classifyGameDevice(width: number, height: number, previous?: GameDeviceProfile): GameDeviceProfile {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const tabletBias = previous === undefined ? 0 : previous.startsWith("phone-") ? HYSTERESIS : -HYSTERESIS;
  if (long < TABLET_EDGE + tabletBias) return orientGameDevice("phone", width, height);

  // Enter desktop on a smaller region than the one used to stay in it.
  // The upper bound on laptop height moves in the opposite direction.
  const bias = previous === undefined ? 0 : previous === "desktop" ? -HYSTERESIS : HYSTERESIS;
  if (long >= LARGE_DESKTOP_EDGE + bias || (long >= DESKTOP_EDGE + bias
    && (short <= LAPTOP_SHORT_EDGE - bias || short >= SQUARE_SHORT_EDGE + bias))) {
    return "desktop";
  }
  return orientGameDevice("tablet", width, height);
}
