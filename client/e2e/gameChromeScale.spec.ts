/// <reference lib="dom" />

import { expect, test, type Page } from "@playwright/test";
import type { GameState, WaitingFor } from "../src/adapter/types";
import { PROTOCOL_VERSION } from "../src/generated/protocol-versions";
import { gameStateFactory } from "../src/test/factories/gameStateFactory";
import { gameObjectFactory } from "../src/test/factories/gameObjectFactory";

test("the desktop hand yields the painted priority column width through a live resize", async ({ page }) => {
  // The board shell and priority control mount before a network match starts.
  // Keep the room local to the test; no engine action is needed to resize it.
  await page.routeWebSocket(/.*/, () => {});
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto("/game/chrome-scale?mode=join&code=CHROME");
  const hand = page.locator('[data-flex-zone="playerHandRow"]');
  const priority = page.getByTestId("action-rail-column").getByTestId("priority-control");
  for (const [width, height, expected] of [
    [1920, 1000, 300], [2560, 1400, 389], [3840, 2080, 578], [1920, 1000, 300],
  ]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => Math.round(await priority.evaluate(el => el.getBoundingClientRect().width))).toBe(expected);
    await expect.poll(async () => Math.round(await hand.evaluate(el => parseFloat(getComputedStyle(el).paddingRight)))).toBe(expected + 16);
  }
  // Save through a real preference control, so this exercises the current
  // persisted layout schema without duplicating the game's default bands.
  await priority.getByRole("group").getByRole("button").first().dispatchEvent("click");
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("phase-preferences")!);
    saved.state.flexLayout.scales = { ...saved.state.flexLayout.scales, actionRail: 1.5 };
    localStorage.setItem("phase-preferences", JSON.stringify(saved));
  });
  await page.reload();
  await page.setViewportSize({ width: 3840, height: 2080 });
  await expect.poll(async () => Math.round(await priority.evaluate(el => el.getBoundingClientRect().width))).toBe(867);
  await expect.poll(async () => Math.round(await hand.evaluate(el => parseFloat(getComputedStyle(el).paddingRight)))).toBe(883);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(hand).toHaveCSS("padding-right", "0px");
  await expect(page.getByTestId("action-rail-column")).toHaveCount(0);
});

async function joinTable(page: Page, state: GameState) {
  await page.routeWebSocket(/.*/, socket => {
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw));
      if (message.type === "JoinGameWithPassword") socket.send(JSON.stringify({
        type: "GameStarted", data: { your_player: 0, state_revision: 1, state,
          full_key: { game_code: "SIZING", generation: 1 }, player_token: "seat-0",
          legal_actions: [{ type: "MulliganDecision", data: { choice: { type: "Keep" } } }],
        },
      }));
    });
    socket.send(JSON.stringify({ type: "ServerHello", data: {
      server_version: "test", build_commit: "test", protocol_version: PROTOCOL_VERSION, mode: "Full",
    } }));
  });
  await page.goto("/game/row-fit?mode=join&code=SIZING&server=wss://table.example/ws");
}

for (const prompt of ["declare", "bottom", "companion"] as const) {
  test(`opening cards fit without scrolling during ${prompt}`, async ({ page }) => {
    const hand = Array.from({ length: 7 }, (_, i) => gameObjectFactory.inHand().named(`Card ${i + 1}`).build());
    const waiting: WaitingFor = prompt === "companion"
      ? { type: "CompanionReveal", data: { player: 0, eligible_companions: [
          { name: hand[0].name, source: { type: "Dedicated" } },
        ] } }
      : { type: "MulliganDecision", data: { free_first_mulligan: false, pending: [{
          player: 0, mulligan_count: prompt === "declare" ? 0 : 1,
          phase: prompt === "declare" ? { type: "Declare" } : { type: "BottomCards", count: 1, then: { type: "Keep" } },
        }] } };
    await joinTable(page, gameStateFactory.withPlayers({ id: 0, hand: hand.map(c => c.id) }, 1)
      .withObjects(...hand).waitingFor(waiting).build());
    const strip = page.locator(".mulligan-card-area .overflow-x-auto");
    await expect(strip.locator(".flex-shrink-0")).toHaveCount(prompt === "companion" ? 1 : 7);
    await expect(page.locator(".card-scale-reset .border-t button").first()).toBeVisible();
    for (const [width, height] of [[1280, 720], [1600, 1000], [1920, 1080], [1280, 720]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => strip.evaluate(el => {
        const overlay = el.closest<HTMLElement>(".fixed")!;
        const card = el.querySelector<HTMLElement>(".flex-shrink-0")!;
        const face = card.querySelector<HTMLElement>('[class~="h-[var(--card-h)]"]')!;
        return [face.offsetWidth, face.offsetHeight, el.scrollWidth - el.clientWidth, overlay.scrollHeight - overlay.clientHeight];
      })).toEqual([Math.round((width - 176) / 7), Math.round((width - 176) / 5), 0, 0]);
    }
  });
}

test("resizing the live board preserves focused opponent fronts and contains a tapped end card", async ({ page }) => {
  const land = gameObjectFactory.land().ownedBy(1).onBattlefield().build();
  const creature = gameObjectFactory.creature().ownedBy(1).onBattlefield().build();
  const support = gameObjectFactory.artifact().ownedBy(1).onBattlefield().build();
  const end = gameObjectFactory.artifact().onBattlefield().tapped().build();
  const commander = gameObjectFactory.commander().ownedBy(1).named("Opponent commander").build();
  await joinTable(page, gameStateFactory.commander().withPlayers(0, 1)
    .withObjects(land, creature, support, end, commander).priority(0).build({ command_zone: [commander.id] }));
  for (const [width, height, landW, supportW, cmdW, ceiling] of [
    [1920, 1000, 128, 144, 104, 150], [2560, 1400, 170, 191, 135, 194], [3840, 2080, 253, 284, 201, 289],
    [2560, 1440, 175, 196, 139, 200], [3840, 2160, 262, 294, 209, 300], [5120, 2160, 262, 295, 209, 300],
    [1920, 1000, 128, 144, 104, 150],
  ]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.locator(`[data-permanent-card="${land.id}"]`).evaluate(el => Math.round(el.getBoundingClientRect().width))).toBe(landW);
    await expect.poll(() => page.locator(`[data-permanent-card="${support.id}"]`).evaluate(el => Math.round(el.getBoundingClientRect().width))).toBe(supportW);
    await expect.poll(() => page.locator(`[data-command-card="${commander.id}"]`).evaluate(el => Math.round(el.getBoundingClientRect().width))).toBe(cmdW);
    await expect.poll(() => page.locator(`[data-permanent-card="${creature.id}"]`).evaluate((el, max) => {
      const lane = el.closest<HTMLElement>("[data-creature-lane]")!;
      const y = lane.clientHeight - parseFloat(getComputedStyle(lane).paddingBottom);
      return Math.abs(el.getBoundingClientRect().height - Math.min(y, max));
    }, ceiling)).toBeLessThanOrEqual(1);
    await expect.poll(() => page.locator(`[data-permanent-card="${end.id}"]`).evaluate(el => {
      const card = el.getBoundingClientRect(), frame = el.closest("[data-play-surface]")!.getBoundingClientRect();
      return Math.min(card.left - frame.left, frame.right - card.right, card.top - frame.top, frame.bottom - card.bottom);
    })).toBeGreaterThanOrEqual(3);
    expect(await page.evaluate(() => {
      const root = document.scrollingElement!;
      return Math.max(root.scrollWidth - root.clientWidth, root.scrollHeight - root.clientHeight);
    })).toBeLessThanOrEqual(1);
  }
});

test("a docked log, staggered opponent creatures and a turned land survive reload and live resize", async ({ page }) => {
  const creatures = Array.from({ length: 3 }, () => gameObjectFactory.creature(6, 6).ownedBy(1).onBattlefield().named("Colossal Dreadmaw").build());
  const land = gameObjectFactory.land().ownedBy(1).onBattlefield().tapped().build();
  const local = ["A", "B"].map(name => gameObjectFactory.creature().onBattlefield().named(name).tapped().build());
  await page.setViewportSize({ width: 3840, height: 2080 });
  await joinTable(page, gameStateFactory.withPlayers(0, 1).withObjects(...creatures, land, ...local).priority(0).build());
  const opponent = page.getByTestId("player-area-1");
  const lane = opponent.locator("[data-creature-lane]");
  for (const [width, height, localH] of [[3840, 2080, 289], [2560, 1400, 194], [3840, 2080, 289], [1920, 1000, 150]]) {
    await page.setViewportSize({ width, height });
    await expect(lane.locator("[data-permanent-card]")).toHaveCount(3);
    await expect.poll(() => lane.evaluate((node, ceiling) => {
      const front = node.querySelector<HTMLElement>("[data-permanent-card]")!;
      return Math.abs(front.offsetHeight - Math.min(ceiling, node.clientHeight - parseFloat(getComputedStyle(node).paddingBottom)));
    }, localH)).toBeLessThanOrEqual(1);
    await expect.poll(() => page.locator(`[data-permanent-card="${local[0].id}"]`).evaluate((el, h) => {
      const card = el as HTMLElement;
      const angle = Number(card.dataset.tapAngle) * Math.PI / 180;
      const expectedPaint = h * (Math.cos(angle) + 4 / 3 * Math.sin(angle));
      return Math.max(Math.abs(card.offsetHeight - h), Math.abs(card.getBoundingClientRect().height - expectedPaint));
    }, localH)).toBeLessThanOrEqual(1);
    await expect.poll(() => opponent.locator(`[data-permanent-card="${land.id}"]`).evaluate(el => {
      const frame = el.closest("[data-play-surface]")!.getBoundingClientRect(), box = el.getBoundingClientRect();
      return Math.min(box.top - frame.top, box.left - frame.left, frame.bottom - box.bottom, frame.right - box.right);
    })).toBeGreaterThanOrEqual(3);
    if (height === 1400) {
      // CSS dimensions can change before the next ResizeObserver delivery.
      // Check containment in that same layout pass, not after an arbitrary wait.
      const inset = await opponent.locator(`[data-permanent-card="${land.id}"]`).evaluate(el => {
        const cell = el.closest<HTMLElement>('[data-debug-label="Lands"]')!;
        cell.style.setProperty("--art-crop-base", "308.256px");
        try {
          return el.getBoundingClientRect().top - el.closest("[data-play-surface]")!.getBoundingClientRect().top;
        } finally {
          cell.style.removeProperty("--art-crop-base");
        }
      });
      expect(inset).toBeGreaterThanOrEqual(3);
    }
  }
  await page.setViewportSize({ width: 3840, height: 2080 });
  await page.reload();
  // Pin the allocation, not the front or ruler. A spacious synthetic board
  // alone misses the failure at the play-tester's exact lane height.
  await page.addStyleTag({ content: '[data-play-surface="1"] [data-creature-lane] { flex: 0 0 231px; }' });
  await expect.poll(() => lane.evaluate(el => [el.clientWidth, el.clientHeight])).toEqual([3512, 231]);
  await expect(lane.locator("[data-permanent-card]")).toHaveCount(3);
  await expect.poll(() => lane.locator("[data-permanent-card]").first().evaluate(el => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight])).toEqual([239, 179]);
});

test("the painted hand preview grows beyond its 2160p source and follows the resized fan", async ({ page }) => {
  const card = gameObjectFactory.inHand().named("Resting card").build();
  await joinTable(page, gameStateFactory.withPlayers({ id: 0, hand: [card.id] }, 1).withObjects(card).priority().build());
  const source = page.locator(`[data-hand-card][data-object-id="${card.id}"]`);
  const frame = page.locator("[data-hand-preview-frame]");
  for (const [width, height, resting, enlarged] of [[5120, 2160, 325, 600], [2560, 1440, 216, 400], [5120, 2160, 325, 600]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => source.evaluate(el => (el as HTMLElement).offsetWidth)).toBe(resting);
    await source.hover({ position: { x: 16, y: 16 } });
    await expect.poll(() => frame.evaluate(el => {
      const { width, height } = el.getBoundingClientRect();
      return [Math.round(width), Math.round(height)];
    })).toEqual([enlarged, Math.round(enlarged * 680 / 488)]);
    await page.mouse.move(0, 0);
  }
});
