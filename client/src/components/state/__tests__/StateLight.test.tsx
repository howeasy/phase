// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { StateLight } from "../StateLight.tsx";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";

// Resolved from this file's path: Vite rewrites `new URL("<relative>", import.meta.url)`
// to a root-relative URL, which readFileSync cannot open.
const STYLESHEET = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../StateLight.css"),
  "utf8",
);

// happy-dom drops gradients containing nested functions. jsdom retains this
// variable-bearing shorthand, but does not resolve it into background-image.
// Assert the applied gradient and its tone binding, not browser pixel output.
describe("StateLight", () => {
  let style: HTMLStyleElement;
  beforeEach(() => {
    usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
    style = document.createElement("style");
    style.textContent = STYLESHEET;
    document.head.append(style);
  });
  afterEach(() => style.remove());
  afterEach(cleanup);

  it("stays mounted when the light clears, keeping the rose tone for the fade", () => {
    const { container, rerender } = render(<StateLight tone="rose" side="top" act="them" />);
    const wash = container.querySelector(".state-light")!;
    expect(wash).toHaveAttribute("data-state-lit", "true");

    rerender(<StateLight tone={null} side="top" act="them" />);
    expect(container.querySelector(".state-light")).toBe(wash);
    expect(wash).toHaveAttribute("data-state-lit", "false");
    expect(wash).toHaveAttribute("data-state-tone", "rose");
    expect(wash).toHaveAttribute("data-state-side", "top");
  });

  it("cross-fades a direct actor change without recoloring the outgoing wash", () => {
    const { container, rerender } = render(<StateLight tone="emerald" side="bottom" act="me" />);
    const outgoing = container.querySelector('[data-state-lit="true"]');
    const incoming = container.querySelector('[data-state-tone="rose"]');
    expect(incoming).toHaveAttribute("data-state-lit", "false");
    rerender(<StateLight tone="rose" side="top" act="them" />);
    expect(outgoing).toHaveAttribute("data-state-lit", "false");
    expect(outgoing).toHaveAttribute("data-state-tone", "emerald");
    expect(outgoing).toHaveAttribute("data-state-side", "bottom");
    expect(incoming).toHaveAttribute("data-state-lit", "true");
    expect(incoming).toHaveAttribute("data-state-side", "top");
  });

  it.each(["rose", "amber", "emerald"] as const)("renders a dark-backed, calm %s wash with paced fades", (tone) => {
    const { container, rerender } = render(<StateLight tone={tone} side="bottom" />);
    const wash = container.querySelector<HTMLElement>('[data-state-lit="true"]')!;
    const computed = getComputedStyle(wash);
    const background = computed.background;
    expect(background).toContain(
      `color-mix(in srgb, var(--state-who) ${tone === "emerald" ? "30%" : "18%"}, transparent)`,
    );
    expect(background).toContain(
      tone === "emerald" ? "rgb(2 20 14 / 0.3) 45%" : "rgb(2 6 23 / 0.25) 45%",
    );
    expect(background).toContain(tone === "emerald" ? "75% 100% at 50% 100%" : "55% 100% at 50% 100%");
    expect(background).toContain("transparent 78%");
    expect(computed.getPropertyValue("--state-who")).toBe({
      rose: "#f43f5e", amber: "#f59e0b", emerald: "#10b981",
    }[tone]);
    expect(computed.opacity).toBe("1");
    expect(computed.transitionDuration).toBe("900ms, 550ms, 400ms");
    rerender(<StateLight tone={null} side="bottom" />);
    expect(wash.style.transitionDuration).toBe("350ms, 550ms, 400ms");
    expect(getComputedStyle(wash).opacity).toBe("0");
    expect(getComputedStyle(wash).background).toBe(background);
  });
});
