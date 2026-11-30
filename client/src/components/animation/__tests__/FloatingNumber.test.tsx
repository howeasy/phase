import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FloatingNumber } from "../FloatingNumber";

vi.mock("framer-motion", () => ({
  motion: {
    div: ({
      children,
      onAnimationComplete,
      ...props
    }: {
      children: React.ReactNode;
      onAnimationComplete?: () => void;
      style?: React.CSSProperties;
      initial?: Record<string, number>;
      animate?: Record<string, number>;
      transition?: Record<string, number>;
    }) => (
      <div
        data-testid="floating-number"
        data-transition-duration={props.transition?.duration}
        style={props.style}
        onClick={onAnimationComplete}
      >
        {children}
      </div>
    ),
  },
}));

describe("FloatingNumber", () => {
  const baseProps = {
    value: -3,
    position: { x: 100, y: 200 },
    color: "#ef4444",
    onComplete: vi.fn(),
  };

  afterEach(() => {
    cleanup();
  });

  it("renders with the value text", () => {
    render(<FloatingNumber {...baseProps} />);
    expect(screen.getByTestId("floating-number")).toHaveTextContent("-3");
  });

  it("formats positive values with a + prefix", () => {
    render(<FloatingNumber {...baseProps} value={5} />);
    expect(screen.getByTestId("floating-number")).toHaveTextContent("+5");
  });

  it.each([[1, 24], [2, 24], [3, 36], [6, 36], [7, 54], [12, 54]])(
    "keeps the tier of a %i-damage hit readable without movement",
    (amount, size) => {
      render(<FloatingNumber {...baseProps} value={-amount} damage={{ width: 60, height: 80, angleDeg: 0, still: true }} />);
      expect(screen.getByText(`−${amount}`)).toHaveStyle({ fontSize: `${size}px` });
    },
  );

  it.each([[2, 0], [3, .54], [7, .66]])("shows the red burst only for a medium or heavy hit (%i)", (amount, seconds) => {
    render(<FloatingNumber {...baseProps} value={-amount} damage={{ width: 60, height: 80, angleDeg: 0, still: false }} />);
    const ring = screen.getAllByTestId("floating-number").find(node => node.textContent === "");
    if (seconds === 0) expect(ring).toBeUndefined();
    else expect(ring).toHaveAttribute("data-transition-duration", String(seconds));
  });

  it("uses default speedMultiplier of 1.0", () => {
    render(<FloatingNumber {...baseProps} />);
    const el = screen.getByTestId("floating-number");
    expect(el.dataset.transitionDuration).toBe("0.9");
  });

  it("applies custom speedMultiplier to duration", () => {
    render(<FloatingNumber {...baseProps} speedMultiplier={0.5} />);
    const el = screen.getByTestId("floating-number");
    expect(el.dataset.transitionDuration).toBe("0.45");
  });

  it("calls onComplete when animation finishes", () => {
    const onComplete = vi.fn();
    render(<FloatingNumber {...baseProps} onComplete={onComplete} />);
    screen.getByTestId("floating-number").click();
    expect(onComplete).toHaveBeenCalledOnce();
  });
});
