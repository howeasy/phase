import { describe, expect, it } from "vitest";

import { MOMENT_KINDS, MOMENTS } from "../momentTable.ts";

describe("the moment table", () => {
  it("associates each holder event with its own badge", () => {
    expect(MOMENT_KINDS.map((kind) => [MOMENTS[kind].event, MOMENTS[kind].home.designation])).toEqual([
      ["MonarchChanged", "monarch"],
      ["InitiativeTaken", "initiative"],
    ]);
  });
});
