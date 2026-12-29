import { act, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { loadLocaleArt } from "../../../services/scryfall.ts";
import { useConnectivityStore } from "../../../stores/connectivityStore.ts";
import { MomentCueLayer } from "../../animation/MomentCueLayer.tsx";

it("requests neither locale shards nor pictures when Offline Mode starts during the token-table reads", async () => {
  // The app's TypeScript lib predates Promise.withResolvers.
  let finishMonarch!: (body: Response) => void;
  let finishInitiative!: (body: Response) => void;
  const monarchTable = new Promise<Response>((resolve) => { finishMonarch = resolve; });
  const initiativeTable = new Promise<Response>((resolve) => { finishInitiative = resolve; });
  const fetchData = vi.fn((url: string) => {
    if (url === __SCRYFALL_DATA_URL__) return monarchTable;
    if (url === __SCRYFALL_TOKEN_IMAGES_URL__) return initiativeTable;
    return Promise.resolve(new Response(null, { status: 404 }));
  });
  const requestImage = vi.fn();
  const { browserOnline, forcedOffline } = useConnectivityStore.getState();
  vi.stubGlobal("fetch", fetchData);
  vi.stubGlobal("Image", class {
    set src(url: string) { requestImage(url); }
  });
  useConnectivityStore.setState({ browserOnline: true, forcedOffline: false });
  // Make German the resident locale without resolving either token's oracle.
  await loadLocaleArt("de", "");
  const layer = render(<MomentCueLayer />);
  try {
    expect(fetchData.mock.calls.flat()).toEqual([__SCRYFALL_DATA_URL__, __SCRYFALL_TOKEN_IMAGES_URL__]);
    act(() => useConnectivityStore.getState().setForcedOffline(true));
    const face = { art_crop: "https://img.example/token.jpg" };
    await act(async () => {
      finishMonarch(new Response(JSON.stringify({
        "token:the monarch": {
          name: "The Monarch", oracle_id: "12b00000-0000-4000-8000-000000000001", face_names: ["the monarch"],
          mana_cost: "", cmc: 0, type_line: "Token", colors: [], color_identity: [], keywords: [], faces: [face],
        },
      })));
      finishInitiative(new Response(JSON.stringify({
        "scryfall:2c65185b-6cf0-451d-985e-56aa45d9a57d": {
          name: "Undercity // The Initiative", oracle_id: "abc00000-0000-4000-8000-000000000002",
          face_names: ["undercity", "the initiative"], faces: [face, face],
        },
      })));
    });
    expect(fetchData.mock.calls.flat()).toEqual([__SCRYFALL_DATA_URL__, __SCRYFALL_TOKEN_IMAGES_URL__]);
    expect(requestImage).not.toHaveBeenCalled();
  } finally {
    layer.unmount();
    await loadLocaleArt("en", "");
    useConnectivityStore.setState({ browserOnline, forcedOffline });
    vi.unstubAllGlobals();
  }
});
