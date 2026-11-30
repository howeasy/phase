import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CardImage } from "../CardImage.tsx";
import { CardBackFallback } from "../CardBackFallback.tsx";
import { DecodedCardImage, cardImageDecoded } from "../DecodedCardImage.tsx";
import { HandDrawAnimation } from "../../animation/HandDrawAnimation.tsx";
import { ResolvedAnimationImage } from "../../animation/ResolvedAnimationImage.tsx";

const art = vi.hoisted(() => ({
  src: "/normal.png" as string | null,
  isLoading: false,
  rungs: { small: "/small.png", normal: "/normal.png" },
  advanceFailedSource: vi.fn(),
}));
vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardImage: () => art,
  useCardBackImage: () => ({ src: "/pack-back.png", isLoading: false }),
}));
vi.mock("../../../hooks/useEngineCardData.ts", () => ({ useEngineCardData: () => null }));

// The client's ES2020 Promise library predates Promise.withResolvers.
function deferredDecode(image: HTMLImageElement) {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  image.decode = vi.fn(() => promise);
  Object.defineProperties(image, {
    complete: { configurable: true, value: true },
    naturalWidth: { configurable: true, value: 146 },
  });
  return { resolve, reject };
}

beforeEach(() => {
  art.src = "/normal.png";
  art.rungs = { small: "/small.png", normal: "/normal.png" };
  art.isLoading = false;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const snapshot = { objectId: 7, cardName: "Island", faceIndex: 0, isToken: false };

describe("decoded card surfaces", () => {
  it("keeps a visible card under a loaded but undecoded destination image", async () => {
    const { container } = render(<CardImage cardName="Island" loading="eager" />);
    const image = screen.getByRole("img", { name: "Island" }) as HTMLImageElement;
    const decode = deferredDecode(image);
    fireEvent.load(image);
    expect(image).toHaveStyle({ opacity: "0" });
    expect(screen.getByText("Island")).toBeVisible();
    expect(cardImageDecoded(image)).toBe(false);
    expect(image).toHaveAttribute("loading", "eager");
    expect(image).toHaveAttribute("sizes", "200px");
    await act(async () => decode.resolve());
    expect(image.style.opacity).not.toBe("0");
    expect(cardImageDecoded(image)).toBe(true);
    expect(container.querySelector("[data-card-image-pending]")).toBeNull();
    expect(screen.queryByText("Island")).toBeNull();
  });

  it("renders a named pending destination even before its art URL resolves", () => {
    art.src = null;
    art.isLoading = true;
    const { container } = render(<CardImage cardName="Island" loading="eager" />);
    expect(screen.getByText("Island")).toBeVisible();
    expect(container.querySelector("[data-card-image-pending]")).not.toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it("decodes a cached element at mount rather than waiting for another load event", async () => {
    const decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue(undefined);
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    const width = vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(146);
    const ready = vi.fn();
    render(<DecodedCardImage src="/cached.png" alt="Island" fallback={<span>Waiting</span>} onReady={ready} />);
    await act(async () => { await Promise.resolve(); });
    expect(decode).toHaveBeenCalledTimes(1);
    expect(ready).toHaveBeenCalledWith(screen.getByRole("img", { name: "Island" }));
    expect(screen.queryByText("Waiting")).toBeNull();
    decode.mockRestore();
    complete.mockRestore();
    width.mockRestore();
  });

  it("ignores stale decodes when an installed pack or responsive ladder changes", async () => {
    const ready = vi.fn();
    const { rerender } = render(<ResolvedAnimationImage snapshot={snapshot} size="normal" alt="Island"
      displayWidth={135} fallback={<span>Waiting</span>} onReady={ready} />);
    const old = screen.getByAltText("Island") as HTMLImageElement;
    const oldDecode = deferredDecode(old);
    fireEvent.load(old);
    art.src = "blob:installed-front";
    art.rungs = { small: "blob:installed-small", normal: "blob:installed-front" };
    rerender(<ResolvedAnimationImage snapshot={snapshot} size="normal" alt="Island"
      displayWidth={135} fallback={<span>Waiting</span>} onReady={ready} />);
    const image = screen.getByAltText("Island") as HTMLImageElement;
    const decode = deferredDecode(image);
    fireEvent.load(image);
    expect(image).toHaveAttribute("srcset", "blob:installed-small 146w, blob:installed-front 488w");
    expect(image).toHaveAttribute("sizes", "135px");
    await act(async () => oldDecode.resolve());
    expect(ready).not.toHaveBeenCalled();
    expect(screen.getByText("Waiting")).toBeVisible();
    await act(async () => decode.resolve());
    expect(ready).toHaveBeenCalledTimes(1);
    expect(ready).toHaveBeenCalledWith(image, "blob:installed-front");
  });

  it.each([false, true])("preserves a visible fallback after network/decode failure (decode: %s)", async (decodeFailure) => {
    render(<CardImage cardName="Island" loading="eager" />);
    const image = screen.getByRole("img", { name: "Island" }) as HTMLImageElement;
    if (decodeFailure) {
      const decode = deferredDecode(image);
      fireEvent.load(image);
      await act(async () => decode.reject(new Error("bad image")));
    } else {
      fireEvent.error(image);
    }
    expect(screen.getByText("Island")).toBeVisible();
    expect(image).toHaveStyle({ opacity: "0" });
    expect(art.advanceFailedSource).toHaveBeenCalledWith(art.src);
  });

  it("keeps the public back pattern visible while its visual-pack image decodes", async () => {
    const { container } = render(<CardBackFallback />);
    const image = screen.getByRole("img", { name: "Card back" }) as HTMLImageElement;
    const decode = deferredDecode(image);
    fireEvent.load(image);
    expect(image).toHaveStyle({ opacity: "0" });
    expect(container.querySelector("[aria-hidden] div")).not.toBeNull();
    await act(async () => decode.resolve());
    expect(image.style.opacity).not.toBe("0");
    expect(container.querySelector("[data-card-image-pending]")).toBeNull();
  });

  it.each([
    [false, undefined], [true, undefined],
    [false, "/captured-front.png"], [true, "/captured-front.png"],
  ] as const)("covers a cold flight front until decode (reduced: %s; captured: %s)", async (reduceMotion, sourceImage) => {
    render(<HandDrawAnimation from={{ x: 0, y: 0 }} to={{ x: 100, y: 100, width: 80, height: 112 }}
      snapshot={snapshot} sourceImage={sourceImage} showBack={false} timeScale={1} delayMs={0}
      reduceMotion={reduceMotion} onComplete={vi.fn()} />);
    const image = screen.getByAltText("Island") as HTMLImageElement;
    const decode = deferredDecode(image);
    fireEvent.load(image);
    expect(image).toHaveStyle({ opacity: "0" });
    expect(image.closest("[data-card-image-pending]")!.textContent).not.toContain("Island");
    expect(image.closest("[data-card-image-pending]")!.querySelector('img[src="/pack-back.png"]')).not.toBeNull();
    if (!sourceImage) expect(image).toHaveAttribute("loading", "eager");
    await act(async () => decode.resolve());
    expect(image.style.opacity).not.toBe("0");
  });
});
