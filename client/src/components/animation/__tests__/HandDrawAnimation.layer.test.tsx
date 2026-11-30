import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

import { HandDrawAnimation } from "../HandDrawAnimation.tsx";

vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardBackImage: () => ({ src: "/back.png" }),
}));

function draw(facingDeg: number, y: number, ownerId?: number) {
  return render(
    <HandDrawAnimation
      ownerId={ownerId}
      from={{ x: 900, y: 20 }}
      to={{ x: 400, y, width: 80, height: 112, angleDeg: 0, facingDeg }}
      snapshot={null}
      showBack
      timeScale={1}
      delayMs={0}
      reduceMotion={false}
      onComplete={() => {}}
    />,
  );
}

function topRow(bottom: number): HTMLElement {
  const row = document.createElement("div");
  row.setAttribute("data-flex-zone", "opp-row");
  row.getBoundingClientRect = () => ({ bottom } as DOMRect);
  document.body.appendChild(row);
  return row;
}

const flight = () => document.querySelector("[data-hand-draw-flight]")!;

describe("HandDrawAnimation layer", () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
  });

  it("flies an opponent's draw inside the top row, beneath their nameplate's row", () => {
    const row = topRow(120);
    draw(180, 10);
    expect(row.contains(flight())).toBe(true);
  });

  it("flies an opponent's return inside the same below-plate row", () => {
    const row = topRow(120);
    render(
      <HandDrawAnimation
        from={{ x: 440, y: 66 }}
        fromPose={{ x: 400, y: 10, width: 80, height: 112, facingDeg: 180 }}
        to={{ x: 900, y: 400, width: 80, height: 112 }}
        destination="Library"
        snapshot={null} showBack timeScale={1} delayMs={0} reduceMotion={false}
        onComplete={() => {}}
      />,
    );
    expect(row.contains(flight())).toBe(true);
  });

  it("keeps the viewer's own draw in the overlay", () => {
    const row = topRow(120);
    draw(0, 10);
    expect(row.contains(flight())).toBe(false);
  });

  it("keeps a draw that lands outside the top row in the overlay", () => {
    const row = topRow(0);
    draw(180, 300);
    expect(row.contains(flight())).toBe(false);
  });

  it("keeps a split-seat draw beneath that seat's header instead of the global overlay", () => {
    const row = topRow(100);
    const seatHost = document.createElement("div");
    seatHost.dataset.opponentDrawHost = "3";
    document.body.append(seatHost);
    draw(180, 300, 3);
    expect(seatHost.contains(flight())).toBe(true);
    expect(row.contains(flight())).toBe(false);
  });

  it("keeps split-seat returns in the same protected layer", () => {
    const seatHost = document.createElement("div");
    seatHost.dataset.opponentDrawHost = "3";
    document.body.append(seatHost);
    render(<HandDrawAnimation ownerId={3}
      from={{ x: 440, y: 360 }}
      fromPose={{ x: 400, y: 300, width: 80, height: 112, facingDeg: 180 }}
      to={{ x: 900, y: 400, width: 80, height: 112 }}
      destination="Library" snapshot={null} showBack timeScale={2}
      delayMs={0} reduceMotion onComplete={() => {}} />);
    expect(seatHost.contains(flight())).toBe(true);
  });

  it("leaves an opening-review flight above the modal, even when that owner has a split pane", () => {
    const seatHost = document.createElement("div");
    seatHost.dataset.opponentDrawHost = "3";
    const panel = document.createElement("div");
    panel.dataset.mulliganPanel = "open";
    const review = document.createElement("div");
    review.dataset.mulliganHand = "3";
    panel.append(review);
    document.body.append(seatHost, panel);
    draw(0, 300, 3);
    expect(seatHost.contains(flight())).toBe(false);
  });
});
