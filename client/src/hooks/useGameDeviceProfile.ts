import { useLayoutEffect, useState, type RefObject } from "react";
import { useGameDeviceOverrideStore } from "../stores/gameDeviceOverrideStore.ts";
import { classifyGameDevice, orientGameDevice, type GameDeviceProfile } from "../utils/deviceLayout.ts";
import { observeViewportSize } from "../utils/screenScale.ts";

/** Share the window subscription with the game frame. A frame-only resize
 * (e.g. opening the log) must never count as a change of physical device. */
export function useGameDeviceProfile(measureFrame?: RefObject<(() => void) | null>): GameDeviceProfile {
  const override = useGameDeviceOverrideStore((s) => s.gameDeviceOverride);
  const [viewport, setViewport] = useState(() => {
    const { innerWidth: width, innerHeight: height } = window;
    return { width, height, auto: classifyGameDevice(width, height) };
  });
  useLayoutEffect(() => observeViewportSize(() => {
    const { innerWidth: width, innerHeight: height } = window;
    setViewport((prev) => prev.width === width && prev.height === height ? prev
      : { width, height, auto: classifyGameDevice(width, height, prev.auto) });
    measureFrame?.current?.();
  }), [measureFrame]);

  // Keep auto tracking independently so clearing a forced tier doesn't bias it.
  return override === "auto" ? viewport.auto : orientGameDevice(override, viewport.width, viewport.height);
}
