import { afterEach, describe, expect, it } from "vitest";

import {
  TOKEN_ARRIVAL_TTL_MS,
  clearTokenArrivals,
  peekTokenArrival,
  registerTokenArrival,
} from "../tokenArrival.ts";

afterEach(() => {
  clearTokenArrivals();
});

describe("token arrivals", () => {
  it("hands the card's mount its stagger and fade", () => {
    registerTokenArrival(7, 140, 200, 1000);
    expect(peekTokenArrival(7, 1001)).toEqual({ delayMs: 140, fadeMs: 200, atMs: 1000 });
  });

  it("does not consume, so a tabbed duplicate can animate too", () => {
    registerTokenArrival(7, 0, 200, 1000);
    expect(peekTokenArrival(7, 1001)).not.toBeNull();
    expect(peekTokenArrival(7, 1002)).not.toBeNull();
  });

  it("expires an arrival that no card mounted for", () => {
    registerTokenArrival(7, 0, 200, 1000);
    expect(peekTokenArrival(7, 1000 + TOKEN_ARRIVAL_TTL_MS + 1)).toBeNull();
  });
});
