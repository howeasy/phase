import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { PeekTab } from "../DialogShell.tsx";
import { PeekRestoreTab } from "../DialogHost.tsx";

describe("PeekTab mobile (direction=bottom)", () => {
  afterEach(() => {
    cleanup();
  });

  it("anchors the collapse cue to the dialog top-right", () => {
    render(
      <div className="relative">
        <PeekTab direction="bottom" onClick={() => {}} />
      </div>,
    );
    const button = screen.getByLabelText("Move dialog out of the way");
    expect(button.className).toMatch(/right-3/);
    expect(button.className).toMatch(/top-1/);
    expect(button.className).not.toMatch(/left-1\/2/);
    expect(button.className).not.toMatch(/bottom-0/);
  });
});

describe("PeekRestoreTab mobile (direction=bottom)", () => {
  afterEach(() => {
    cleanup();
  });

  it("anchors the restore cue to the left edge below mid-screen", () => {
    render(<PeekRestoreTab direction="bottom" onClick={() => {}} />);
    const button = screen.getByLabelText("Restore dialog");
    expect(button).toHaveClass("left-[max(env(safe-area-inset-left),0.75rem)]", "top-[63%]", "h-9", "w-9");
    expect(button.className).not.toMatch(/\b(?:right-|bottom-|left-1\/2)/);
  });
});

describe("PeekRestoreTab desktop (direction=right)", () => {
  afterEach(cleanup);

  it("keeps the restore cue centered on the safe right edge", () => {
    render(<PeekRestoreTab direction="right" onClick={() => {}} />);
    const button = screen.getByLabelText("Restore dialog");
    expect(button).toHaveClass("right-[max(env(safe-area-inset-right),0.75rem)]", "top-1/2", "-translate-y-1/2");
    expect(button.className).not.toMatch(/\b(?:left-|bottom-)/);
  });
});

describe("PeekTab desktop (direction=right)", () => {
  afterEach(() => {
    cleanup();
  });

  it("keeps the collapse cue on the dialog right edge", () => {
    render(
      <div className="relative">
        <PeekTab direction="right" onClick={() => {}} />
      </div>,
    );
    const button = screen.getByLabelText("Move dialog out of the way");
    expect(button.className).toMatch(/right-0/);
    expect(button.className).toMatch(/top-1\/2/);
  });
});
