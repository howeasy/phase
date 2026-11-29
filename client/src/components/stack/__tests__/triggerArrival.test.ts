import { describe, expect, it } from "vitest";

import { triggerArrival } from "../triggerArrival.ts";

describe("triggerArrival", () => {
  it("waits half a second at the reference speed", () => {
    expect(triggerArrival(0, 1)).toEqual({ delay: 0.5, duration: 0.26, ease: "easeOut" });
  });

  it("shortens with the animation speed and never lengthens", () => {
    expect(triggerArrival(0, 0.5)).toMatchObject({ delay: 0.25, duration: 0.13 });
    expect(triggerArrival(0, 2)).toMatchObject({ delay: 0.5, duration: 0.26 });
  });

  it("is immediate at speed 0", () => {
    expect(triggerArrival(3, 0)).toEqual({ delay: 0, duration: 0 });
  });
});
