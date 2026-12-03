import { afterEach, describe, expect, it, vi } from "vitest";
import { CARD_TEXTURE_MIN_PX, rasterized, uploadableTexture } from "../cardVfxScene.ts";

/** A Grizzly Bears scan as the browser reports it: `naturalWidth` and
 *  `naturalHeight` are the density-corrected size of a responsive image. */
function scan(attributes: { srcset?: string; naturalWidth: number; naturalHeight: number }): HTMLImageElement {
  const image = document.createElement("img");
  image.alt = "Grizzly Bears";
  if (attributes.srcset) image.setAttribute("srcset", attributes.srcset);
  Object.defineProperty(image, "naturalWidth", { value: attributes.naturalWidth });
  Object.defineProperty(image, "naturalHeight", { value: attributes.naturalHeight });
  return image;
}

function mockCanvasContext() {
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  return drawImage;
}

afterEach(() => vi.restoreAllMocks());

describe("a card picture uploaded to the 3D scene", () => {
  it("leaves an image without a responsive source alone", () => {
    const image = scan({ naturalWidth: 488, naturalHeight: 680 });
    expect(rasterized(image)).toBe(image);
  });

  it("leaves a canvas alone", () => {
    const canvas = document.createElement("canvas");
    expect(rasterized(canvas)).toBe(canvas);
  });

  it("redraws a responsive image at no less than a card scan's width, keeping its shape", () => {
    const drawImage = mockCanvasContext();
    const image = scan({ srcset: "small.jpg 1x, large.jpg 2x", naturalWidth: 244, naturalHeight: 340 });
    const upload = rasterized(image);
    expect(upload).toBeInstanceOf(HTMLCanvasElement);
    const canvas = upload as HTMLCanvasElement;
    expect(canvas.width).toBe(CARD_TEXTURE_MIN_PX);
    expect(canvas.height).toBe(Math.round((CARD_TEXTURE_MIN_PX * 340) / 244));
    expect(drawImage).toHaveBeenCalledWith(image, 0, 0, canvas.width, canvas.height);
  });

  it("keeps a larger responsive image at its own width", () => {
    mockCanvasContext();
    const canvas = rasterized(scan({ srcset: "a.jpg 1x, b.jpg 2x", naturalWidth: 976, naturalHeight: 1360 })) as HTMLCanvasElement;
    expect(canvas.width).toBe(976);
    expect(canvas.height).toBe(1360);
  });

  it("hands the scene's texture the redrawn canvas, not the responsive element", () => {
    mockCanvasContext();
    const image = scan({ srcset: "small.jpg 1x, large.jpg 2x", naturalWidth: 244, naturalHeight: 340 });
    const texture = uploadableTexture(image);
    expect(texture.image).toBeInstanceOf(HTMLCanvasElement);
    expect((texture.image as HTMLCanvasElement).width).toBe(CARD_TEXTURE_MIN_PX);
  });

  it("hands the scene's texture a plain image as it is", () => {
    const image = scan({ naturalWidth: 488, naturalHeight: 680 });
    expect(uploadableTexture(image).image).toBe(image);
  });

  it("rounds the height of a density-corrected image from its own aspect", () => {
    mockCanvasContext();
    const third = rasterized(scan({ srcset: "a.jpg 3x", naturalWidth: 162, naturalHeight: 226 })) as HTMLCanvasElement;
    expect([third.width, third.height]).toEqual([CARD_TEXTURE_MIN_PX, 681]);
  });

  it("falls back to the element when the picture has not loaded or no canvas is available", () => {
    const empty = scan({ srcset: "a.jpg 1x", naturalWidth: 0, naturalHeight: 0 });
    expect(rasterized(empty)).toBe(empty);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const loaded = scan({ srcset: "a.jpg 1x", naturalWidth: 244, naturalHeight: 340 });
    expect(rasterized(loaded)).toBe(loaded);
  });
});
