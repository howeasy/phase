import { afterEach, describe, expect, it } from "vitest";

import {
  TOKEN_ARRIVAL_TTL_MS,
  claimTokenArrivalGlow,
  clearTokenArrivals,
  noteTokenArrivalCommit,
  peekTokenArrival,
  registerTokenArrival,
} from "../tokenArrival.ts";

afterEach(() => {
  clearTokenArrivals();
});

describe("token arrivals", () => {
  it("hands the card's mount its stagger and fade", () => {
    registerTokenArrival(7, 140, 200, 1);
    noteTokenArrivalCommit(1, 1000);
    expect(peekTokenArrival(7, 1000)).toEqual({ delayMs: 140, fadeMs: 200 });
  });

  it("keeps the entrance through a long presentation, then starts the grace at the commit", () => {
    registerTokenArrival(7, 140, 200, 1);
    // The action's steps can run for far longer than the grace. Before the
    // commit the cards do not exist, so nothing has expired.
    const committedAt = 1000 + TOKEN_ARRIVAL_TTL_MS * 10;
    expect(peekTokenArrival(7, committedAt - 1)).not.toBeNull();

    // The clock belongs to the producing snapshot's commit; a mount right
    // after it still animates even though the presentation ran long before.
    noteTokenArrivalCommit(1, committedAt);
    expect(peekTokenArrival(7, committedAt + 1)).not.toBeNull();
  });

  it("does not replay an entrance committed long before a seat is first shown", () => {
    registerTokenArrival(7, 140, 200, 1);
    noteTokenArrivalCommit(1, 1000);

    // The viewer only opens the producing seat minutes later: the token was
    // created while the seat was off screen, so its entrance is long over.
    expect(peekTokenArrival(7, 1000 + TOKEN_ARRIVAL_TTL_MS + 1)).toBeNull();
  });

  it("does not consume, so a duplicate surface may animate too", () => {
    registerTokenArrival(7, 0, 200, 1);
    noteTokenArrivalCommit(1, 1000);
    expect(peekTokenArrival(7, 1001)).not.toBeNull();
    expect(peekTokenArrival(7, 1002)).not.toBeNull();
  });

  it("expires a mount's entry a grace after the commit, not after the first mount", () => {
    registerTokenArrival(7, 0, 200, 1);
    noteTokenArrivalCommit(1, 1000);
    expect(peekTokenArrival(7, 1000)).not.toBeNull();
    expect(peekTokenArrival(7, 1000 + TOKEN_ARRIVAL_TTL_MS + 1)).toBeNull();
  });

  it("ignores a commit that predates the token's snapshot", () => {
    noteTokenArrivalCommit(4, 500);
    registerTokenArrival(7, 0, 200, 5);
    // Snapshot 5 has not committed yet: the cards are still to come.
    expect(peekTokenArrival(7, 500 + TOKEN_ARRIVAL_TTL_MS * 10)).not.toBeNull();
    noteTokenArrivalCommit(5, 1000);
    expect(peekTokenArrival(7, 1001)).not.toBeNull();
  });

  it("does not renew an already committed snapshot's grace on a delayed registration", () => {
    noteTokenArrivalCommit(4, 100);
    noteTokenArrivalCommit(4, 2000);
    registerTokenArrival(7, 0, 200, 4);
    expect(peekTokenArrival(7, 100 + TOKEN_ARRIVAL_TTL_MS + 1)).toBeNull();
  });

  it("claims a batch's glow once, including through a collapsed group's ids", () => {
    const glow = { key: "token-glow:9:7", sourceId: 9, durationMs: 360 };
    registerTokenArrival(7, 0, 200, 1, glow);
    registerTokenArrival(8, 70, 200, 1, glow);

    expect(claimTokenArrivalGlow([7, 8])).toBe(glow);
    expect(claimTokenArrivalGlow([7, 8])).toBeNull();
  });

  it("finds the batch glow from a representative that covers a member id", () => {
    const glow = { key: "token-glow:9:8", sourceId: 9, durationMs: 360 };
    registerTokenArrival(8, 70, 200, 1, glow);

    expect(claimTokenArrivalGlow([7, 8])).toBe(glow);
  });

  it("does not replay an expired glow from a seat that was never shown", () => {
    const glow = { key: "token-glow:9:7", sourceId: 9, durationMs: 360 };
    registerTokenArrival(7, 0, 200, 1, glow);
    noteTokenArrivalCommit(1, 1000);

    expect(claimTokenArrivalGlow([7], 1000 + TOKEN_ARRIVAL_TTL_MS + 1)).toBeNull();
  });
});
