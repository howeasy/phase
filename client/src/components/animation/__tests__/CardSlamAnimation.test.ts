import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CARD_SLAM_FLIGHT_MS } from "../../../animation/types.ts";
import { COMBAT_STRIKE_BANDS } from "../../../animation/combatStrike.ts";
import { director } from "../../../animation/director.ts";
import {
  applyCardKnockback, applyCardSlam, CARD_KNOCKBACK_MS,
  applyCombatSlam, applyCombatKnockback, cancelCombatMotions, travellingCard, scheduleCombatContact,
} from "../CardSlamAnimation.tsx";

const FRAME_MS = 16;

function card() {
  const el = document.createElement("div");
  el.style.width = "63px";
  el.style.height = "88px";
  el.getBoundingClientRect = () => new DOMRect(0, 0, 63, 88);
  document.body.appendChild(el);
  return el;
}

/** The pixel offset `translate` holds, as [x, y]. */
function offset(el: HTMLElement): [number, number] {
  const [x = "0px", y = "0px"] = el.style.translate.split(" ");
  return [Number.parseFloat(x), Number.parseFloat(y)];
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
});

afterEach(() => {
  cancelCombatMotions();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("applyCardSlam", () => {
  it.each([90, 17, 12])("keeps the same swing bow and shadow scale at %i degrees", angle => {
    const upright = card();
    const turned = card();
    upright.getBoundingClientRect = () => new DOMRect(200 - 63 / 2, 200 - 88 / 2, 63, 88);
    const r = angle * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    turned.style.transform = `matrix(${c}, ${s}, ${-s}, ${c}, 0, 0)`;
    const width = 63 * Math.abs(c) + 88 * Math.abs(s);
    const height = 63 * Math.abs(s) + 88 * Math.abs(c);
    turned.getBoundingClientRect = () => new DOMRect(200 - width / 2, 200 - height / 2, width, height);
    const start = performance.now();
    applyCardSlam(upright, 450, 100, 1, vi.fn(), start);
    applyCardSlam(turned, 450, 100, 1, vi.fn(), start);
    vi.advanceTimersByTime(80);
    expect(offset(turned)[0]).toBeCloseTo(offset(upright)[0]);
    expect(offset(turned)[1]).toBeCloseTo(offset(upright)[1]);
    // The same shadow, within floating-point noise from the turned measurement.
    const numbers = (el: HTMLElement) => (el.style.filter.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
    expect(numbers(turned)).toHaveLength(numbers(upright).length);
    numbers(upright).forEach((n, i) => expect(numbers(turned)[i]).toBeCloseTo(n));
    vi.advanceTimersByTime(600);
  });
  it("adds a perspective pitch over the card's own transform and cancels it at rest", () => {
    const el = card();
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel, startTime: null }) as unknown as Animation);
    el.animate = animate;
    const band = COMBAT_STRIKE_BANDS.heavy;

    applyCardSlam(el, 31.5, -400, 2, vi.fn(), performance.now(), band);

    const [frames, options] = animate.mock.calls[0] as unknown as [
      Keyframe[],
      KeyframeAnimationOptions,
    ];
    expect(options).toEqual({ duration: (band.flightMs + band.returnMs) * 2, composite: "add" });
    expect(String(frames[0].transform)).toMatch(/^perspective\([\d.]+px\) rotate3d\(1, 0, 0, 0\.00deg\)$/);
    expect(frames.some((frame) => !String(frame.transform).endsWith(" 0.00deg)"))).toBe(true);
    expect(cancel).not.toHaveBeenCalled();
    vi.advanceTimersByTime((band.flightMs + band.returnMs) * 2 + FRAME_MS);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("moves a tapped pile toward the HUD in viewport axes", () => {
    const pile = card();
    pile.dataset.groupVisual = "true";
    pile.style.transform = "rotate(90deg)";
    const rep = card();
    pile.append(rep);
    applyCardSlam(rep, 231.5, 44, 1, vi.fn(), performance.now());
    vi.advanceTimersByTime(CARD_SLAM_FLIGHT_MS + FRAME_MS);
    expect(offset(pile)[0]).toBeGreaterThan(180);
    expect(Math.abs(offset(pile)[1])).toBeLessThan(10);
    expect(rep.style.translate).toBe("");
  });

  it("winds back, lands on the shared impact clock, and returns to rest", () => {
    const el = card();
    el.style.zIndex = "50";
    el.style.rotate = "45deg";
    el.style.filter = "blur(1px)";
    const ownRotate = el.style.rotate;
    const ownFilter = el.style.filter;
    const impact = vi.fn();
    applyCardSlam(el, 231.5, 44, 1, impact, performance.now());

    vi.advanceTimersByTime(3 * FRAME_MS);
    expect(offset(el)[0]).toBeLessThan(0);
    // The raise grows the card and leans it.
    expect(Number.parseFloat(el.style.scale)).toBeGreaterThan(1);
    expect(Number.parseFloat(el.style.rotate)).toBeLessThan(0);
    expect(impact).not.toHaveBeenCalled();
    vi.advanceTimersByTime(CARD_SLAM_FLIGHT_MS - 3 * FRAME_MS);
    expect(impact).not.toHaveBeenCalled();
    vi.advanceTimersByTime(FRAME_MS);
    expect(impact).toHaveBeenCalledOnce();
    expect(offset(el)[0]).toBeGreaterThan(180);
    vi.advanceTimersByTime(4 * FRAME_MS);
    expect(offset(el)[0]).toBeLessThan(195);
    vi.advanceTimersByTime(300);
    expect(impact).toHaveBeenCalledOnce();
    // Every property written during the swing is restored exactly, including
    // ones the element already carried.
    expect([
      el.style.translate,
      el.style.scale,
      el.style.rotate,
      el.style.filter,
      el.style.zIndex,
    ]).toEqual(["", "", ownRotate, ownFilter, "50"]);
    expect(applyCardSlam(el, 231.5, 44, 1, impact, performance.now())).toBe(true);
    vi.advanceTimersByTime(600);
  });

  it("creeps through a heavy wind-up and lands at the band's flight", () => {
    const el = card();
    const impact = vi.fn();
    const band = COMBAT_STRIKE_BANDS.heavy;
    applyCardSlam(el, 400, 0, 1, impact, performance.now(), band);

    vi.advanceTimersByTime(4 * FRAME_MS); // 64 ms: back into the wind-up
    expect(offset(el)[0]).toBeLessThan(0);

    vi.advanceTimersByTime(200); // 256 ms: still creeping, near its deepest
    expect(offset(el)[0]).toBeLessThan(-20);

    vi.advanceTimersByTime(144); // 400 ms: the lunge has crossed home
    expect(offset(el)[0]).toBeGreaterThan(0);
    expect(impact).not.toHaveBeenCalled();

    vi.advanceTimersByTime(144); // 544 ms: first frame past the 540 ms flight
    expect(impact).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(band.flightMs + band.returnMs);
  });

  it("stretches the whole swing, impact included, by the pace", () => {
    const el = card();
    const impact = vi.fn();
    const band = COMBAT_STRIKE_BANDS.light;
    applyCardSlam(el, 400, 0, 2, impact, performance.now(), band);

    vi.advanceTimersByTime(band.flightMs * 2); // 600 ms: last frame before it
    expect(impact).not.toHaveBeenCalled();

    vi.advanceTimersByTime(FRAME_MS); // first frame past the paced flight
    expect(impact).toHaveBeenCalledOnce();

    vi.advanceTimersByTime((band.flightMs + band.returnMs) * 2);
  });

  it.each(["visible", "hidden"] as const)("delivers an overdue impact only with a visible board (%s)", visibility => {
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue(visibility);
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    const el = card();
    const impact = vi.fn();
    const start = performance.now();
    applyCardSlam(el, 400, 0, 1, impact, start);
    frames.shift()!(start + 1000);
    expect(impact).toHaveBeenCalledTimes(visibility === "visible" ? 1 : 0);
    expect(el.style.translate).toBe("");
    raf.mockRestore();
    state.mockRestore();
  });
});

describe("applyCardKnockback", () => {
  it("V12-3: the struck card is pushed along the blow, rocks, and comes back to rest with its styles cleared", () => {
    const el = card();
    expect(applyCardKnockback(el, 30, 0, 3, 1)).toBe(true);

    vi.advanceTimersByTime(4 * FRAME_MS);
    const [x, y] = offset(el);
    expect(x).toBeGreaterThan(1);
    expect(Math.abs(y)).toBeLessThan(0.01);
    expect(el.style.rotate).not.toBe("");
    expect(Number.parseFloat(el.style.scale)).toBeLessThan(1);

    vi.advanceTimersByTime(CARD_KNOCKBACK_MS);
    expect([el.style.translate, el.style.rotate, el.style.scale]).toEqual(["", "", ""]);
  });

  it("V12-3: a card mid-slam is not knocked back, and a knocked-back card does not slam until it rests", () => {
    const slamming = card();
    expect(applyCardSlam(slamming, 400, 0, 1, () => {}, performance.now())).toBe(true);
    expect(applyCardKnockback(slamming, 1, 0, 3, 1)).toBe(false);

    const struck = card();
    expect(applyCardKnockback(struck, 1, 0, 3, 1)).toBe(true);
    expect(applyCardSlam(struck, 400, 0, 1, () => {}, performance.now())).toBe(false);
    vi.advanceTimersByTime(CARD_KNOCKBACK_MS + FRAME_MS);
    expect(applyCardSlam(struck, 400, 0, 1, () => {}, performance.now())).toBe(true);
    vi.advanceTimersByTime(CARD_SLAM_FLIGHT_MS + 1000);
  });

  it("V12-3: the knockback lasts as long as the pace makes it", () => {
    const el = card();
    applyCardKnockback(el, 0, 30, 3, 2);
    vi.advanceTimersByTime(CARD_KNOCKBACK_MS + FRAME_MS);
    expect(el.style.translate).not.toBe("");
    vi.advanceTimersByTime(CARD_KNOCKBACK_MS);
    expect(el.style.translate).toBe("");
  });
});

describe("combat surfaces", () => {
  it.each([90, 17, 12])("carries full chrome from a %i-degree pile without throwing its count or under-cards", angle => {
    const pile = card();
    const r = angle * Math.PI / 180;
    pile.style.transform = `matrix(${Math.cos(r)}, ${Math.sin(r)}, ${-Math.sin(r)}, ${Math.cos(r)}, 0, 0)`;
    pile.style.filter = "brightness(0.72)";
    pile.dataset.groupVisual = "true";
    const count = document.createElement("button");
    count.textContent = "×5";
    const rep = card();
    rep.dataset.groupedIds = "7 8 9 10 11";
    rep.innerHTML = '<span>3/3</span><span>Flying</span><span>+1/+1</span>';
    pile.append(rep, count);
    const impact = vi.fn();
    const stop = applyCombatSlam(rep, 7, 400, 0, 1, COMBAT_STRIKE_BANDS.light, impact);
    const layer = document.querySelector<HTMLElement>('[data-combat-strike="7"]')!;
    expect(layer.parentElement).toBe(document.body);
    expect(Number(layer.style.zIndex)).toBeGreaterThan(40);
    expect(layer.textContent).toBe("3/3Flying+1/+1");
    expect(layer.textContent).not.toContain("×5");
    expect(rep.style.visibility).toBe("");
    const [shadow, motion] = Array.from(layer.children) as HTMLElement[];
    expect(parseFloat(shadow.style.filter.slice(5))).toBeCloseTo(7 * 88 / 102);
    vi.advanceTimersByTime(64);
    expect(motion.style.transform).toMatch(/^perspective\(.+\) rotate3d\(.+\) rotate\(.+\) scale\(.+\)$/);
    expect(shadow.style.transform).toMatch(/^scale\(/);
    expect(pile.style.translate).toBe("");
    vi.advanceTimersByTime(236);
    expect(impact).toHaveBeenCalledOnce();
    expect(travellingCard(7)!.x).toBeGreaterThan(380);
    stop();
    expect(rep.style.visibility).toBe("");
    expect(count.isConnected).toBe(true);
    expect(travellingCard(7)).toBeUndefined();
  });

  it("never replaces concurrent member strikes with immediate numbers", () => {
    const rep = card();
    const first = vi.fn(), second = vi.fn();
    applyCombatSlam(rep, 1, 400, 0, 1, COMBAT_STRIKE_BANDS.light, first);
    applyCombatSlam(rep, 2, 400, 0, 2, COMBAT_STRIKE_BANDS.light, second);
    vi.advanceTimersByTime(300);
    expect(first).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(second).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(176);
    expect(rep.style.visibility).toBe("hidden");
    vi.advanceTimersByTime(760);
    expect(rep.style.visibility).toBe("");
  });

  it("aborts before contact without a late hit or a leaked veil, and permits the next strike", () => {
    const rep = card();
    const signal = new AbortController();
    const hit = vi.fn();
    applyCombatSlam(rep, 1, 400, 0, 1, COMBAT_STRIKE_BANDS.heavy, hit, signal.signal);
    signal.abort();
    vi.advanceTimersByTime(2000);
    expect(hit).not.toHaveBeenCalled();
    expect(rep.style.visibility).toBe("");
    expect(document.querySelector("[data-combat-strike]")).toBeNull();
    applyCombatSlam(rep, 1, 400, 0, 1, COMBAT_STRIKE_BANDS.light, hit);
    vi.advanceTimersByTime(300);
    expect(hit).toHaveBeenCalledOnce();
  });

  it.each(Object.values(COMBAT_STRIKE_BANDS))("uses the power band's mock push, rock and compression ($arc)", band => {
    const defender = card();
    defender.innerHTML = "<span>4/4</span><span>2 loyalty</span>";
    const stop = applyCombatKnockback(defender, 1, 0, band, 2);
    vi.advanceTimersByTime(128);
    const k = .064;
    const weight = band.arc <= .4 ? .25 : band.arc <= .6 ? .5 : band.arc <= .85 ? .75 : 1;
    const push = (7 + 8 * weight) * (1 - Math.exp(-k * 40)) * Math.exp(-k * 6);
    const rock = (4 + 7 * weight) * Math.exp(-k * 8) * Math.sin(k * 22);
    expect(defender.style.translate).toContain(`${push}px`);
    expect(defender.style.rotate).toContain(`${rock}deg`);
    expect(parseFloat(defender.style.scale)).toBeCloseTo(1 - .05 * (1 - Math.exp(-k * 50)) * Math.exp(-k * 9));
    expect(defender.textContent).toBe("4/42 loyalty");
    expect(defender.style.visibility).toBe("");
    stop();
    expect([defender.style.translate, defender.style.rotate, defender.style.scale]).toEqual(["", "", ""]);
  });

  it("converts recoil inside a turned host into that host's axes", () => {
    const host = card();
    host.style.transform = "matrix(0, 1, -1, 0, 0, 0)";
    const target = card();
    host.append(target);
    applyCombatKnockback(target, 1, 0, COMBAT_STRIKE_BANDS.light, 1);
    vi.advanceTimersByTime(64);
    const values = [...target.style.translate.matchAll(/\+ (-?[\d.e+-]+)px/g)].map(match => Number(match[1]));
    expect(Math.abs(values[0])).toBeLessThan(.001);
    expect(values[1]).toBeLessThan(-1);
  });
});

it("explicit skip cancels strikes, no-travel contacts and recoil without late impacts", () => {
  const source = card(), defender = card();
  const hit = vi.fn();
  applyCombatSlam(source, 1, 400, 0, 1, COMBAT_STRIKE_BANDS.heavy, hit);
  scheduleCombatContact(hit, 540);
  applyCombatKnockback(defender, 1, 0, COMBAT_STRIKE_BANDS.heavy, 1);
  vi.advanceTimersByTime(64);
  director.skip("all");
  vi.advanceTimersByTime(2000);
  expect(hit).not.toHaveBeenCalled();
  expect(source.style.visibility).toBe("");
  expect([defender.style.translate, defender.style.rotate, defender.style.scale]).toEqual(["", "", ""]);
  expect(document.querySelector("[data-combat-strike]")).toBeNull();
});

it("lets every recoil tail finish on a shared defender without restoring its styles early", () => {
  const target = card();
  target.style.translate = "3px 4px";
  applyCombatKnockback(target, 1, 0, COMBAT_STRIKE_BANDS.light, 1);
  vi.advanceTimersByTime(400);
  applyCombatKnockback(target, 1, 0, COMBAT_STRIKE_BANDS.colossal, 1);
  vi.advanceTimersByTime(416);
  expect(parseFloat(target.style.scale)).toBeLessThan(1);
  expect(target.style.translate).not.toBe("3px 4px");
  vi.advanceTimersByTime(416);
  expect(target.style.translate).toBe("3px 4px");
  expect(target.style.scale).toBe("");
});

it("retains self-contained attack-chevron gradients when the original card unmounts", () => {
  const source = card();
  source.innerHTML = '<svg><defs><linearGradient id="attack-light"><stop offset="0" stop-color="orange"/></linearGradient></defs><path fill="url(#attack-light)" d="M0 0L1 1"/></svg>';
  applyCombatSlam(source, 1, 400, 0, 1, COMBAT_STRIKE_BANDS.light, () => {});
  source.remove();
  const layer = document.querySelector("[data-combat-strike]")!;
  const gradient = layer.querySelector("linearGradient")!;
  expect(gradient.id).not.toBe("attack-light");
  expect(layer.querySelector("path")!.getAttribute("fill")).toBe(`url(#${gradient.id})`);
});
