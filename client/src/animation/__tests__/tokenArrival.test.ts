import { afterEach, describe, expect, it } from "vitest";

import {
  TOKEN_ARRIVAL_TTL_MS,
  claimTokenArrivalGlow,
  clearTokenArrivals,
  peekTokenArrival,
  registerTokenArrival,
} from "../tokenArrival.ts";

afterEach(() => {
  clearTokenArrivals();
});

describe("token arrivals", () => {
  it("hands the card's mount its stagger and fade", () => {
    registerTokenArrival(7, 140, 200);
    expect(peekTokenArrival(7, 1000)).toEqual({ delayMs: 140, fadeMs: 200 });
  });

  it("still animates a card that mounts long after its presentation", () => {
    registerTokenArrival(7, 140, 200);
    // The action's steps can run for far longer than the old 2s presentation
    // TTL; the clock belongs to the mount, not to the presentation.
    expect(peekTokenArrival(7, 1000 + TOKEN_ARRIVAL_TTL_MS * 10)).not.toBeNull();
  });

  it("does not consume, so a duplicate surface may animate too", () => {
    registerTokenArrival(7, 0, 200);
    expect(peekTokenArrival(7, 1001)).not.toBeNull();
    expect(peekTokenArrival(7, 1002)).not.toBeNull();
  });

  it("expires a mount's entry a grace after the first mount, not the presentation", () => {
    registerTokenArrival(7, 0, 200);
    expect(peekTokenArrival(7, 1000)).not.toBeNull();
    expect(peekTokenArrival(7, 1000 + TOKEN_ARRIVAL_TTL_MS + 1)).toBeNull();
  });

  it("claims a batch's glow once, including through a collapsed group's ids", () => {
    const glow = { key: "token-glow:9:7", sourceId: 9, durationMs: 360 };
    registerTokenArrival(7, 0, 200, glow);
    registerTokenArrival(8, 70, 200, glow);

    expect(claimTokenArrivalGlow([7, 8])).toBe(glow);
    expect(claimTokenArrivalGlow([7, 8])).toBeNull();
  });

  it("finds the batch glow from a representative that covers a member id", () => {
    const glow = { key: "token-glow:9:8", sourceId: 9, durationMs: 360 };
    registerTokenArrival(8, 70, 200, glow);

    expect(claimTokenArrivalGlow([7, 8])).toBe(glow);
  });
});
