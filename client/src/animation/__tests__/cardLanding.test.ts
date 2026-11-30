import { describe, expect, it } from "vitest";
import { commitCardLandings, rememberCardLanding, takeCardLanding } from "../cardLanding.ts";

describe("engine-stamped landings", () => {
  it("consumes an arrival exactly once for its incarnation and session", () => {
    rememberCardLanding(9001, 4, 6, 1, 100);
    expect(takeCardLanding(9001, 4, 6, 1, 101)).toBe(true);
    expect(takeCardLanding(9001, 4, 6, 1, 102)).toBe(false);
  });
  it("cannot animate the same id's later re-entry or a replaced session", () => {
    rememberCardLanding(9002, 4, 6, 1, 100);
    expect(takeCardLanding(9002, 5, 6, 1, 101)).toBe(false);
    rememberCardLanding(9002, 4, 6, 1, 100);
    expect(takeCardLanding(9002, 4, 7, 1, 101)).toBe(false);
  });
  it("does not guess legacy incarnations or replay an expired arrival", () => {
    rememberCardLanding(9003, undefined, 6, 1, 100);
    expect(takeCardLanding(9003, 0, 6, 1, 101)).toBe(false);
    rememberCardLanding(9003, 4, 6, 1, 100);
    commitCardLandings(1, 6, 100);
    expect(takeCardLanding(9003, 4, 6, 1, 13_000)).toBe(false);
  });
  it("keeps a future entry through an old surface read and a long animation queue", () => {
    rememberCardLanding(9004, 5, 6, 2, 100);
    expect(takeCardLanding(9004, 4, 6, 1, 101)).toBe(false);
    commitCardLandings(2, 6, 30_000);
    expect(takeCardLanding(9004, 5, 6, 2, 30_001)).toBe(true);
  });
});
