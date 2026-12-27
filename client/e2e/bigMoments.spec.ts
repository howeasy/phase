import { expect, test, type Page } from "@playwright/test";

import { confirmDiscardNone, discardNoneButton, dragFromHandToBoard, payIfOffered, resolveUntilLabel } from "./bigMomentActions";
import { bigMomentCards, bigMomentState, boardState, HAND_ID } from "./bigMomentsState";
import { openOnlineFixture } from "./onlineGameFixture";
import { openSave } from "./phoneLayoutState";

declare global {
  interface Window {
    __filmStart?: () => void;
    __filmAdvance?: (deltaMs: number) => void;
  }
}

test.describe("the big moments on a desktop board", () => {
  test.use({ viewport: { width: 1280, height: 720 }, hasTouch: false, isMobile: false, deviceScaleFactor: 1 });

  async function load(page: Page, scene: "initiative" | "blessing" | "blessingStack" | "night", speed = 2): Promise<void> {
    await openSave(page, JSON.stringify(bigMomentState(scene)), "auto", { animationSpeedMultiplier: speed, spellPaymentMode: "auto" }, bigMomentCards);
    await expect(page.locator("[data-moment-cue]")).toHaveCount(0);
  }

  test("taking the initiative shows its label, then the label goes", async ({ page }) => {
    await load(page, "initiative");
    // Seat 0 resolves Seasoned Dungeoneer, then its enters trigger.
    const label = await resolveUntilLabel(page, "initiative");
    await expect(label).toHaveCount(0, { timeout: 15_000 });
  });

  test("simultaneous transfers paint both badges from commit, then fly the crown and flash the initiative", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const before = boardState({ seats: 2, creatures: [], extra: { monarch: 1, initiative: 1 } });
    const { deliver } = await openOnlineFixture(page, before, {
      database: bigMomentCards, playerCount: 2, preferences: { animationSpeedMultiplier: 2 },
    });
    const atSeat = (seat: number, kind: string) =>
      page.locator(`[data-player-hud="${seat}"] [data-designation="${kind}"]`).filter({ visible: true });
    await expect(atSeat(1, "monarch")).toHaveCount(1);
    await expect(atSeat(1, "initiative")).toHaveCount(1);

    const recording = await page.evaluateHandle(() => {
      const result = { flight: false, initiativeMotion: false, flash: false, misordered: false, misplaced: false, blink: false, done: false };
      let committed = false;
      const badge = (kind: string) => Array.from(document.querySelectorAll(`[data-player-hud="0"] [data-designation="${kind}"]`))
        .find((node) => node.checkVisibility({ visibilityProperty: true }));
      const drawn = (node: Element | undefined | null) =>
        node?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ?? false;
      const frame = () => {
        const crown = badge("monarch");
        const initiative = badge("initiative");
        committed ||= !!crown && !!initiative;
        if (committed && (!drawn(crown) || !drawn(initiative))) result.blink = true;
        result.flight ||= drawn(document.querySelector('[data-moment-flight="monarch"]'));
        result.initiativeMotion ||= !!document.querySelector(
          '[data-moment-flight="initiative"], [data-moment-cue="initiative"]',
        );
        const glow = document.querySelector('[data-moment-glow="initiative"]');
        if (glow && drawn(glow) && initiative) {
          result.flash = true;
          result.misordered ||= !result.flight || !!document.querySelector('[data-moment-cue="monarch"], [data-moment-flight="monarch"]');
          const a = glow.getBoundingClientRect();
          const b = initiative.getBoundingClientRect();
          result.misplaced ||= Math.hypot(a.left + a.width / 2 - b.left - b.width / 2,
            a.top + a.height / 2 - b.top - b.height / 2) > 3;
        }
        result.done = result.flash && !glow;
        if (!result.done) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      return result;
    });
    deliver({ ...before, monarch: 0, initiative: 0 }, [
      { type: "MonarchChanged", data: { player_id: 0 } },
      { type: "InitiativeTaken", data: { player_id: 0 } },
    ]);
    await expect.poll(() => recording.jsonValue()).toEqual({
      flight: true, initiativeMotion: false, flash: true, misordered: false, misplaced: false, blink: false, done: true,
    });
    await expect(atSeat(0, "monarch")).toHaveCSS("opacity", "1");
    await expect(atSeat(0, "initiative")).toHaveCSS("opacity", "1");
  });

  test("gaining the city's blessing shows its label, then the label goes", async ({ page }) => {
    await load(page, "blessing");
    // Arch of Orazca is the tenth permanent; Ascend gives the city's blessing at once.
    await dragFromHandToBoard(page, HAND_ID);
    const label = page.locator('[data-moment-cue="cityBlessing"][data-form]');
    await expect(label).toBeVisible({ timeout: 15_000 });
    await expect(label).toHaveCount(0, { timeout: 15_000 });
  });

  test("nightfall shows its label and the night tint, then the label goes", async ({ page }) => {
    await load(page, "night");
    await expect(page.getByTestId("night-tint")).toHaveCount(0);
    await dragFromHandToBoard(page, HAND_ID);
    await payIfOffered(page);
    // Into the Night holds the night cue behind its "Discard up to 2 cards" prompt.
    const discardNone = discardNoneButton(page);
    const resolve = page.getByRole("button", { name: "Resolve", exact: true }).filter({ visible: true }).first();
    await expect(async () => {
      if (await discardNone.count() === 0) await resolve.click({ timeout: 500 }).catch(() => undefined);
      await expect(discardNone).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await confirmDiscardNone(page);
    const label = page.locator('[data-moment-cue="night"][data-form]');
    await expect(label).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("night-tint")).toHaveCSS("opacity", "0.5");
    await expect(label).toHaveCount(0, { timeout: 15_000 });
  });

  test("nightfall under Preferences waits and plays once after they close", async ({ page }) => {
    await load(page, "night");
    await dragFromHandToBoard(page, HAND_ID);
    await payIfOffered(page);
    const resolve = page.getByRole("button", { name: "Resolve", exact: true }).filter({ visible: true }).first();
    await expect(resolve).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Game menu", exact: true }).click();
    await page.getByRole("button", { name: "Settings", exact: true }).filter({ visible: true }).first().click();
    const panel = page.locator("[data-peek-yields]");
    await expect(panel).toBeVisible();
    // The panel covers the button, so the press is dispatched on it directly.
    await expect(async () => {
      if (await resolve.count() > 0) await resolve.dispatchEvent("click");
      await expect(resolve).toHaveCount(0, { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    const discardNone = discardNoneButton(page);
    await expect(discardNone).toBeVisible({ timeout: 15_000 });
    const badge = page.locator('[data-designation="dayNight"][aria-label="Night"]').filter({ visible: true }).first();
    await expect(badge).toBeVisible();
    await expect(badge).toHaveCSS("opacity", "1");
    const label = page.locator('[data-moment-cue="night"][data-form]');
    await page.waitForTimeout(1_000);
    await expect(label).toHaveCount(0);

    // Answer the prompt with zero cards while Preferences are still open; the
    // panel covers it, so the press is dispatched directly. The cue stays held.
    await expect(discardNone).toBeEnabled({ timeout: 15_000 });
    await discardNone.dispatchEvent("click");
    await expect(discardNone).toHaveCount(0, { timeout: 15_000 });
    await expect(panel).toBeVisible();
    await page.waitForTimeout(1_000);
    await expect(label).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(label).toBeVisible({ timeout: 15_000 });
    await expect(label).toHaveCount(0, { timeout: 15_000 });
    await page.waitForTimeout(1_500);
    await expect(label).toHaveCount(0);
  });

  test("the big emblem moves in one calm movement, frame by frame", async ({ page }) => {
    test.setTimeout(120_000);
    // The engine answers in real time after the click; the stepped clock films only the cue.
    await page.clock.install();
    await page.clock.resume();
    await load(page, "blessingStack", 1);
    await page.evaluate(() => {
      const state = { on: false, time: 0 };
      const born = new WeakMap<Animation, number>();
      const animate = Element.prototype.animate;
      Element.prototype.animate = function patched(this: Element, ...args: Parameters<typeof animate>) {
        const animation = animate.apply(this, args) as Animation;
        if (state.on) {
          animation.pause();
          born.set(animation, state.time);
          animation.currentTime = 0;
        }
        return animation;
      };
      window.__filmStart = () => {
        state.on = true;
        state.time = 0;
        for (const animation of document.getAnimations()) {
          const now = Number(animation.currentTime) || 0;
          born.set(animation, -now);
          animation.pause();
          animation.currentTime = now;
        }
      };
      window.__filmAdvance = (deltaMs: number) => {
        if (!state.on) return;
        state.time += deltaMs;
        for (const animation of document.getAnimations()) {
          let start = born.get(animation);
          if (start === undefined) {
            start = state.time;
            born.set(animation, start);
          }
          const elapsed = Math.max(0, state.time - start);
          const end = Number(animation.effect?.getComputedTiming().endTime ?? Number.POSITIVE_INFINITY);
          if (elapsed >= end) {
            if (animation.playState !== "finished") animation.finish();
          } else {
            if (animation.playState !== "paused") animation.pause();
            animation.currentTime = elapsed;
          }
        }
      };
    });
    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 50);
    await page.evaluate(() => window.__filmStart?.());

    const STEP_MS = 1000 / 60;
    let stepIndex = 0;
    let time = 0;
    const advance = async () => {
      const next = stepIndex + 1;
      const delta = Math.round(next * STEP_MS) - Math.round(stepIndex * STEP_MS);
      stepIndex = next;
      await page.clock.runFor(delta);
      await page.evaluate((ms) => window.__filmAdvance?.(ms), delta);
      time += delta;
    };
    const clickResolve = () => page.evaluate(() => {
      const button = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-testid=action-column] button"))
        .find((node) => node.getBoundingClientRect().width > 0 && /^Resolve$/.test((node.textContent ?? "").trim()));
      if (!button) return false;
      button.click();
      return true;
    });
    interface Box { left: number; top: number; width: number; height: number }
    interface Sample {
      time: number;
      cue: boolean;
      emblem: (Box & { opacity: number }) | null;
      word: (Box & { opacity: number }) | null;
      badge: (Box & { opacity: number }) | null;
      plate: Box | null;
    }
    const sample = async (): Promise<Sample> => {
      const raw = await page.evaluate(() => {
        const round = (value: number) => Math.round(value * 100) / 100;
        const boxOf = (node: Element | null | undefined): Box | null => {
          if (!node) return null;
          const box = node.getBoundingClientRect();
          return { left: round(box.left), top: round(box.top), width: round(box.width), height: round(box.height) };
        };
        const effectiveOpacity = (node: Element | null | undefined) => {
          if (!node) return 0;
          let value = 1;
          let current: Element | null = node;
          while (current && current !== document.documentElement) {
            const style = getComputedStyle(current);
            if (style.display === "none" || style.visibility === "hidden") return 0;
            value *= Number(style.opacity);
            current = current.parentElement;
          }
          return value;
        };
        const plate = document.querySelector<HTMLElement>('div[data-player-hud="0"]') ?? document.querySelector<HTMLElement>('[data-player-hud="0"]');
        const cue = document.querySelector<HTMLElement>('[data-moment-cue="cityBlessing"][data-form="big"]');
        const emblem = cue?.querySelector<HTMLElement>("[data-moment-emblem]");
        const word = cue?.querySelector<HTMLElement>("[data-moment-word]");
        const badge = plate?.querySelector<HTMLElement>('[data-designation="cityBlessing"]');
        return {
          cue: !!cue,
          emblem: emblem ? { ...boxOf(emblem)!, opacity: round(effectiveOpacity(emblem)) } : null,
          word: word ? { ...boxOf(word)!, opacity: round(effectiveOpacity(word)) } : null,
          badge: badge ? { ...boxOf(badge)!, opacity: round(effectiveOpacity(badge)) } : null,
          plate: boxOf(plate),
        };
      });
      return { time, ...raw };
    };

    const samples: Sample[] = [];
    let sawCue = false;
    let lastCueTime = 0;
    let clickCooldown = 0;
    for (let frame = 0; frame < 380; frame += 1) {
      if (!sawCue && clickCooldown <= 0) {
        await clickResolve();
        clickCooldown = 90;
      }
      clickCooldown -= 1;
      await advance();
      const next = await sample();
      samples.push(next);
      if (next.cue) {
        if (!sawCue) {
          // No WAAPI progress: even an entire label+fold of JS time cannot hand off.
          await page.clock.runFor(2_000);
          await expect(page.locator('[data-moment-cue="cityBlessing"]')).toHaveAttribute("data-moment-phase", "label");
        }
        sawCue = true;
        lastCueTime = time;
      }
      if (sawCue && !next.cue && time - lastCueTime > 300) break;
      if (!sawCue) await page.waitForTimeout(12);
      else if (frame % 3 === 0) await page.waitForTimeout(4);
    }
    expect(sawCue, "the blessing cue showed").toBe(true);
    expect(samples.at(-1)!.cue, "the cue ended").toBe(false);

    const center = (box: Box) => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
    const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
    const first = samples.findIndex((item) => item.emblem !== null && item.emblem.opacity > 0.01 && item.emblem.width > 0);
    expect(first, "the emblem grew in").toBeGreaterThanOrEqual(0);
    const growStart = samples[first]!;
    const startCenter = center(growStart.emblem!);
    const afterGrowStart = samples.slice(first);
    const grown = afterGrowStart.find((item) => item.emblem !== null && item.emblem.opacity >= 0.99 && item.emblem.width > 0)!;
    expect(grown, "the emblem reached full opacity").toBeDefined();
    const fadeStart = samples.slice(samples.indexOf(grown) + 1)
      .find((item) => item.word !== null && item.word.opacity < 0.97)!;
    expect(fadeStart, "the word started fading").toBeDefined();
    const glideStart = samples.slice(samples.indexOf(grown) + 1)
      .find((item) => item.emblem !== null && distance(center(item.emblem), startCenter) > 1.5)!;
    expect(glideStart, "the emblem started gliding").toBeDefined();
    const arrived = samples.slice(samples.indexOf(fadeStart) + 1)
      .find(({ badge, emblem }) => badge && emblem && distance(center(badge), center(emblem)) <= 2
        && Math.abs(badge.width - emblem.width) <= 2 && Math.abs(badge.height - emblem.height) <= 2)!;
    expect(arrived, "the emblem reached the already visible badge").toBeDefined();
    const wordGone = samples.slice(samples.indexOf(fadeStart) + 1)
      .find((item) => item.word === null || item.word.opacity < 0.05)!;
    expect(wordGone, "the word faded out").toBeDefined();

    // Timing: grow ~220ms, hold ~900ms, word fade ~200ms, glide ~400ms, then a short tail.
    expect(grown.time - growStart.time).toBeGreaterThanOrEqual(120);
    expect(grown.time - growStart.time).toBeLessThanOrEqual(320);
    expect(fadeStart.time - grown.time).toBeGreaterThanOrEqual(800);
    expect(fadeStart.time - grown.time).toBeLessThanOrEqual(980);
    expect(Math.abs(glideStart.time - fadeStart.time)).toBeLessThanOrEqual(50);
    expect(arrived.time - glideStart.time).toBeGreaterThanOrEqual(300);
    expect(arrived.time - glideStart.time).toBeLessThanOrEqual(480);
    expect(wordGone.time - fadeStart.time).toBeGreaterThanOrEqual(150);
    expect(wordGone.time - fadeStart.time).toBeLessThanOrEqual(290);

    // Grow-in opacity eases at both ends, without a large first-frame jump.
    const growSamples = samples.slice(first, samples.indexOf(grown) + 1);
    for (let index = 0; index < growSamples.length; index += 1) {
      const previousOpacity = samples[first + index - 1]?.emblem?.opacity ?? 0;
      const delta = growSamples[index]!.emblem!.opacity - previousOpacity;
      expect(delta, `grow opacity step at ${growSamples[index]!.time}`).toBeGreaterThanOrEqual(-0.02);
      expect(delta, `grow opacity step at ${growSamples[index]!.time}`).toBeLessThanOrEqual(0.15);
    }

    // Stands completely still: no drop, no squash, and the plate does not bump.
    const plateAtStart = growStart.plate!;
    for (const item of samples.slice(first)) {
      expect(item.plate, `plate at ${item.time}`).not.toBeNull();
      expect(Math.abs(item.plate!.left - plateAtStart.left), `plate left at ${item.time}`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(item.plate!.top - plateAtStart.top), `plate top at ${item.time}`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(item.plate!.width - plateAtStart.width), `plate width at ${item.time}`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(item.plate!.height - plateAtStart.height), `plate height at ${item.time}`).toBeLessThanOrEqual(0.5);
    }
    for (const item of samples.slice(first, samples.indexOf(glideStart))) {
      if (!item.emblem) continue;
      expect(distance(center(item.emblem), startCenter), `still during grow/hold at ${item.time}`).toBeLessThanOrEqual(1.5);
    }
    for (const item of samples.slice(samples.indexOf(grown), samples.indexOf(fadeStart))) {
      if (!item.word) continue;
      expect(item.word.opacity, `word holds at ${item.time}`).toBeGreaterThanOrEqual(0.9);
    }

    // The glide is one straight eased line to the badge; the emblem shrinks with it.
    const restCenter = startCenter;
    const badgeCenter = center(arrived.badge!);
    const total = distance(restCenter, badgeCenter);
    expect(total).toBeGreaterThan(10);
    const axis = { x: (badgeCenter.x - restCenter.x) / total, y: (badgeCenter.y - restCenter.y) / total };
    let previousAlong = -Infinity;
    let previousCenter = restCenter;
    for (const item of samples.slice(samples.indexOf(glideStart), samples.indexOf(arrived) + 1)) {
      const emblem = item.emblem;
      if (!emblem) continue;
      const at = center(emblem);
      const offset = at.x - restCenter.x;
      const perpendicular = Math.abs(offset * axis.y - (at.y - restCenter.y) * axis.x);
      expect(perpendicular, `straight line at ${item.time}`).toBeLessThanOrEqual(1.5);
      const along = offset * axis.x + (at.y - restCenter.y) * axis.y;
      expect(along, `monotonic glide at ${item.time}`).toBeGreaterThanOrEqual(previousAlong - 1);
      previousAlong = along;
      expect(distance(at, previousCenter), `glide step at ${item.time}`).toBeLessThanOrEqual(total * 0.12 + 2);
      previousCenter = at;
      expect(emblem.opacity, `emblem opaque in glide at ${item.time}`).toBeGreaterThanOrEqual(0.9);
    }
    // At arrival the emblem sits on the already visible badge.
    expect(distance(center(arrived.emblem!), badgeCenter)).toBeLessThanOrEqual(2);
    expect(Math.abs(arrived.emblem!.width - arrived.badge!.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(arrived.emblem!.height - arrived.badge!.height)).toBeLessThanOrEqual(2);

    const committed = samples.findIndex(({ badge }) => badge !== null);
    expect(committed, "the badge commits before the emblem grows").toBeLessThanOrEqual(first);
    expect(committed).toBeGreaterThanOrEqual(0);
    for (const item of samples.slice(committed)) {
      expect(item.badge?.opacity, `the badge stays visible at ${item.time}`).toBeGreaterThan(0.9);
    }
    const last = samples.at(-1)!;
    expect(last.emblem).toBeNull();
    expect(last.badge, "the badge stays after the cue").not.toBeNull();
    expect(last.badge!.opacity).toBeGreaterThan(0.5);
  });
});
