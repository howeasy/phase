import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useConnectivityStore } from "../../../stores/connectivityStore.ts";
import { LogArt } from "../LogArt.tsx";

const token = vi.hoisted(() => ({
  byRef: vi.fn(async (): Promise<{ src: string; faceIndex: number } | null> => null),
  nameSearch: vi.fn(async () => "https://cards.example/blue-spirit.jpg"),
}));

vi.mock("../../../services/scryfall.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../services/scryfall.ts")>();
  return {
    ...actual,
    fetchTokenImageAssetByRef: token.byRef,
    fetchTokenImageUrl: token.nameSearch,
    loadScryfallData: vi.fn(async () => null),
    loadLocaleArt: vi.fn(async () => new Map()),
    isLocaleArtReady: vi.fn(() => true),
    resolveOracleIdSync: vi.fn(() => null),
    resolveFaceIndexSync: vi.fn(() => null),
    getCardPrintings: vi.fn(async () => []),
  };
});

vi.mock("../../../services/visualPacks/repository.ts", () => ({
  VisualPackRepository: class {},
  visualPackRepository: {
    currentRevision: () => "0",
    subscribe: () => () => {},
    resolve: async ({ remote }: { remote?: { src: string } }) => ({
      revision: "0",
      sources: remote
        ? [{ kind: "remote" as const, src: remote.src }, { kind: "fallback" as const, src: null }]
        : [{ kind: "fallback" as const, src: null }],
    }),
  },
}));

describe("log token art", () => {
  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", undefined);
    token.byRef.mockClear();
    token.nameSearch.mockClear();
    useConnectivityStore.setState({ forcedOffline: false, browserOnline: true });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("leaves a grey tile when the engine's token reference is not in the loaded token data", async () => {
    const { container } = render(
      <LogArt name="Spirit" token={{ scryfall_id: "missing-spirit", preset_id: "spirit" }} />,
    );
    await waitFor(() => expect(token.byRef).toHaveBeenCalled());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    expect(token.nameSearch).not.toHaveBeenCalled();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-log-art]")).not.toBeNull();
  });
});
