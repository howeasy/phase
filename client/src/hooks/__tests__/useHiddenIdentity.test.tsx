import { act, cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { useHiddenIdentity } from "../useHiddenIdentity.ts";

afterEach(cleanup);

function Copy({ hidden, cards }: { hidden: boolean; cards: number[] }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useHiddenIdentity(host, hidden);
  return (
    <div ref={setHost}>
      <div data-command-dock="opponent">
        {cards.map((id) => <span key={id} data-object-id={id} />)}
      </div>
    </div>
  );
}

const ids = (root: HTMLElement) => [...root.querySelectorAll("[data-object-id]")].map((node) => node.getAttribute("data-object-id"));

describe("useHiddenIdentity", () => {
  it("sets the card and dock names aside while hidden, new cards included, and gives them back", async () => {
    const { container, rerender } = render(<Copy hidden cards={[1]} />);
    await act(async () => {});
    expect(ids(container)).toEqual([]);
    expect(container.querySelector("[data-command-dock]")).toBeNull();
    await act(async () => { rerender(<Copy hidden cards={[1, 2]} />); });
    expect(ids(container), "a card drawn while hidden").toEqual([]);
    await act(async () => { rerender(<Copy hidden={false} cards={[1, 2]} />); });
    expect(ids(container)).toEqual(["1", "2"]);
    expect(container.querySelector("[data-command-dock]")?.getAttribute("data-command-dock")).toBe("opponent");
  });
});
