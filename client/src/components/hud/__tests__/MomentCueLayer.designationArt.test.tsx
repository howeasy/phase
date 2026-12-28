import { act, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { loadedDesignationArt, preloadDesignationArt } from "../../../hooks/useDesignationTokenArt.ts";
import * as scryfall from "../../../services/scryfall.ts";
import { useConnectivityStore } from "../../../stores/connectivityStore.ts";
import { MomentCueLayer } from "../../animation/MomentCueLayer.tsx";

vi.mock("../../../services/scryfall.ts", async (importOriginal) => ({
  ...await importOriginal<typeof scryfall>(),
  fetchTokenImageAssetByRef: vi.fn(),
  fetchTokenImageUrl: vi.fn(),
  fetchLocalTokenImageUrl: vi.fn(),
}));

it("requests no emblem art on an offline mount and preloads it when connectivity returns", async () => {
  const monarch = "https://img.example/monarch.jpg";
  const initiative = "https://img.example/initiative.jpg";
  vi.mocked(scryfall.fetchLocalTokenImageUrl).mockResolvedValue(monarch);
  vi.mocked(scryfall.fetchTokenImageAssetByRef).mockResolvedValue({ src: initiative, faceIndex: 1 });
  const requestImage = vi.fn();
  vi.stubGlobal("Image", class {
    set src(url: string) { requestImage(url); }
  });
  const { browserOnline, forcedOffline } = useConnectivityStore.getState();
  useConnectivityStore.setState({ browserOnline: true, forcedOffline: true });

  const layer = render(<MomentCueLayer />);
  try {
    expect(scryfall.fetchLocalTokenImageUrl).not.toHaveBeenCalled();
    expect(scryfall.fetchTokenImageAssetByRef).not.toHaveBeenCalled();
    expect(requestImage).not.toHaveBeenCalled();

    await act(async () => useConnectivityStore.getState().setForcedOffline(false));

    expect(scryfall.fetchLocalTokenImageUrl).toHaveBeenCalledWith("The Monarch", "art_crop");
    // Nothing has asked for the moment yet: no lookup that could go to the live search.
    expect(scryfall.fetchTokenImageUrl).not.toHaveBeenCalled();
    expect(scryfall.fetchTokenImageAssetByRef).toHaveBeenCalledWith(
      expect.objectContaining({ face_name: "The Initiative" }), "art_crop", "resident",
    );
    expect(requestImage).toHaveBeenCalledWith(monarch);
    expect(requestImage).toHaveBeenCalledWith(initiative);
  } finally {
    layer.unmount();
    useConnectivityStore.setState({ browserOnline, forcedOffline });
    vi.unstubAllGlobals();
  }
});

it("requests no picture when Offline Mode is switched on while the lookup runs", async () => {
  let finish!: (url: string) => void;
  vi.mocked(scryfall.fetchLocalTokenImageUrl).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const requestImage = vi.fn();
  vi.stubGlobal("Image", class {
    set src(url: string) { requestImage(url); }
  });
  const { forcedOffline } = useConnectivityStore.getState();
  useConnectivityStore.setState({ forcedOffline: false });
  try {
    preloadDesignationArt(["cityBlessing"]);
    useConnectivityStore.setState({ forcedOffline: true });
    await act(async () => finish("https://img.example/blessing.jpg"));
    expect(requestImage).not.toHaveBeenCalled();
  } finally {
    useConnectivityStore.setState({ forcedOffline });
    vi.unstubAllGlobals();
  }
});

it("loads a designation picture again after its first attempt failed", async () => {
  const radiation = "https://img.example/radiation.jpg";
  vi.mocked(scryfall.fetchLocalTokenImageUrl).mockResolvedValue(radiation);
  let attempts = 0;
  class ImageAttempt {
    complete = false;
    naturalWidth = 0;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private source = "";
    private readonly attempt = ++attempts;
    private readonly listeners = new Map<string, Set<() => void>>();
    get src() { return this.source; }
    set src(url: string) {
      this.source = url;
      queueMicrotask(() => {
        this.complete = true;
        this.naturalWidth = this.attempt === 1 ? 0 : 1;
        const event = this.attempt === 1 ? "error" : "load";
        if (event === "error") this.onerror?.();
        else this.onload?.();
        for (const listener of this.listeners.get(event) ?? []) listener();
      });
    }
    addEventListener(type: string, listener: () => void) {
      const set = this.listeners.get(type) ?? new Set();
      set.add(listener);
      this.listeners.set(type, set);
    }
    removeEventListener(type: string, listener: () => void) {
      this.listeners.get(type)?.delete(listener);
    }
    decode() {
      return this.attempt === 1 ? Promise.reject(new Error("decode failed")) : Promise.resolve();
    }
  }
  const { browserOnline, forcedOffline } = useConnectivityStore.getState();
  useConnectivityStore.setState({ browserOnline: true, forcedOffline: false });
  vi.stubGlobal("Image", ImageAttempt);
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  try {
    await act(async () => {
      preloadDesignationArt(["radiation"]);
      await settle();
    });
    expect(attempts).toBe(1);
    expect(loadedDesignationArt("radiation")).toBeNull();

    await act(async () => {
      preloadDesignationArt(["radiation"]);
      await settle();
    });
    expect(attempts).toBe(2);
    expect(loadedDesignationArt("radiation")).toBe(radiation);
  } finally {
    useConnectivityStore.setState({ browserOnline, forcedOffline });
    vi.unstubAllGlobals();
  }
});
