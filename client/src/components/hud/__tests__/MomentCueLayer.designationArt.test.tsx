import { act, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import * as scryfall from "../../../services/scryfall.ts";
import { useConnectivityStore } from "../../../stores/connectivityStore.ts";
import { MomentCueLayer } from "../../animation/MomentCueLayer.tsx";

vi.mock("../../../services/scryfall.ts", async (importOriginal) => ({
  ...await importOriginal<typeof scryfall>(),
  fetchTokenImageAssetByRef: vi.fn(),
  fetchTokenImageUrl: vi.fn(),
}));

it("requests no emblem art on an offline mount and preloads it when connectivity returns", async () => {
  const monarch = "https://img.example/monarch.jpg";
  const initiative = "https://img.example/initiative.jpg";
  vi.mocked(scryfall.fetchTokenImageUrl).mockResolvedValue(monarch);
  vi.mocked(scryfall.fetchTokenImageAssetByRef).mockResolvedValue({ src: initiative, faceIndex: 1 });
  const requestImage = vi.fn();
  vi.stubGlobal("Image", class {
    set src(url: string) { requestImage(url); }
  });
  const { browserOnline, forcedOffline } = useConnectivityStore.getState();
  useConnectivityStore.setState({ browserOnline: true, forcedOffline: true });

  const layer = render(<MomentCueLayer />);
  try {
    expect(scryfall.fetchTokenImageUrl).not.toHaveBeenCalled();
    expect(scryfall.fetchTokenImageAssetByRef).not.toHaveBeenCalled();
    expect(requestImage).not.toHaveBeenCalled();

    await act(async () => useConnectivityStore.getState().setForcedOffline(false));

    expect(scryfall.fetchTokenImageUrl).toHaveBeenCalledWith("The Monarch", "art_crop");
    expect(scryfall.fetchTokenImageAssetByRef).toHaveBeenCalledWith(
      expect.objectContaining({ face_name: "The Initiative" }), "art_crop",
    );
    expect(requestImage).toHaveBeenCalledWith(monarch);
    expect(requestImage).toHaveBeenCalledWith(initiative);
  } finally {
    layer.unmount();
    useConnectivityStore.setState({ browserOnline, forcedOffline });
    vi.unstubAllGlobals();
  }
});
