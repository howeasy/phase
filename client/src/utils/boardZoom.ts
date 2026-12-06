/**
 * Live board card zoom: the pure math shared by the wheel, pinch and keyboard
 * inputs. The zoom is a multiplier on top of the Card Size preset; the
 * battlefield row solver still fits every row to its box, so a large zoom
 * saturates at the fit instead of clipping or overlapping.
 */

export const BOARD_ZOOM_MIN = 0.6;
export const BOARD_ZOOM_MAX = 1.5;
export const BOARD_ZOOM_DEFAULT = 1;
/** Keyboard (+/-) step. Wheel and pinch are continuous. */
export const BOARD_ZOOM_KEY_STEP = 0.1;
/** Wheel sensitivity: a 100px notch changes the zoom by about 15%. */
const WHEEL_RATE = 0.0015;

export function clampBoardZoom(value: number): number {
  if (!Number.isFinite(value)) return BOARD_ZOOM_DEFAULT;
  const clamped = Math.min(BOARD_ZOOM_MAX, Math.max(BOARD_ZOOM_MIN, value));
  // Rounds away floating-point noise only. There is deliberately no snap band and no coarse
  // rounding: each wheel event starts from the stored value, so anything discarded here would
  // never accumulate.
  return Math.round(clamped * 1e6) / 1e6;
}

/** Normalise a wheel delta to pixels (line/page modes come from Firefox and some mice). */
export function wheelDeltaPixels(event: { deltaY: number; deltaMode: number }): number {
  if (event.deltaMode === 1) return event.deltaY * 16;
  if (event.deltaMode === 2) return event.deltaY * 400;
  return event.deltaY;
}

/** Scroll up (negative deltaY) zooms in. Multiplicative so each notch feels the same. */
export function zoomAfterWheel(current: number, deltaPixels: number): number {
  return clampBoardZoom(current * Math.exp(-deltaPixels * WHEEL_RATE));
}

export function zoomAfterPinch(startZoom: number, startDistance: number, distance: number): number {
  if (!(startDistance > 0) || !(distance > 0)) return clampBoardZoom(startZoom);
  return clampBoardZoom(startZoom * (distance / startDistance));
}

export function zoomAfterStep(current: number, direction: 1 | -1): number {
  // Step on the 0.1 grid so +,+,- returns to where it started even after a free pinch.
  const stepped = Math.round(current / BOARD_ZOOM_KEY_STEP) * BOARD_ZOOM_KEY_STEP
    + direction * BOARD_ZOOM_KEY_STEP;
  return clampBoardZoom(stepped);
}

export function boardZoomPercent(zoom: number): number {
  return Math.round(zoom * 100);
}
