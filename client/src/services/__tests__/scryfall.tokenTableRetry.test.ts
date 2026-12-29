import { expect, it, vi } from "vitest";

import { fetchTokenImageAssetByRef } from "../scryfall.ts";

it("asks for the token table again after a failed read", async () => {
  const ref = { scryfall_id: "2c65185b-6cf0-451d-985e-56aa45d9a57d", face_name: "Undercity", preset_id: "" };
  const face = { art_crop: "https://img.example/undercity.jpg" };
  const fetchTable = vi.fn()
    .mockRejectedValueOnce(new TypeError("network"))
    .mockResolvedValueOnce(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }))
    .mockResolvedValue(new Response(JSON.stringify({
      [`scryfall:${ref.scryfall_id}`]: {
        name: "Undercity // The Initiative", oracle_id: "abc00000-0000-4000-8000-000000000002",
        face_names: ["undercity", "the initiative"], faces: [face, face],
      },
    })));
  vi.stubGlobal("fetch", fetchTable);
  try {
    expect(await fetchTokenImageAssetByRef(ref, "art_crop")).toBeNull();
    expect(await fetchTokenImageAssetByRef(ref, "art_crop")).toBeNull();
    expect(await fetchTokenImageAssetByRef(ref, "art_crop")).toMatchObject({ src: face.art_crop });
    expect(fetchTable).toHaveBeenCalledTimes(3);
  } finally {
    vi.unstubAllGlobals();
  }
});
