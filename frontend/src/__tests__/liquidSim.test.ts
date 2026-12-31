import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __LIQUID_SIM_INTERNALS,
  acquireLiquidSim,
  detectLiquidPerformanceTier,
  flipLiquidSim,
  LIQUID_TIER_INTERVALS,
  pushLiquidMotion,
  renderLiquidSimFrame,
  renderStaticLiquidFrame,
  resetLiquidPerformanceTierCache,
  resetLiquidSimRegistry,
} from "../lib/liquidSim";
import type { VinylDiscSpec } from "../lib/vinylPressing";

const CLEAR_WHITE_DISC: VinylDiscSpec = {
  label: "Clear With White Liquid Filled",
  finish: "liquid",
  base: "#c4c9cf",
  secondary: "#f5f6f8",
  tertiary: "#ffffff",
  labelColor: "#d4b47c",
};

const MAGENTA_BLUE_DISC: VinylDiscSpec = {
  label: "Magenta Transparent, Blue Liquid Filled",
  finish: "liquid",
  base: "#a83878",
  secondary: "#2d5f94",
  tertiary: "#72a8db",
  labelColor: "#9cb89c",
};

const F1_OIL_DISC: VinylDiscSpec = {
  label: "Clear With Black Liquid Fill (Oil Effect)",
  finish: "liquid",
  base: "#c4c9cf",
  secondary: "#121418",
  tertiary: "#3e4552",
  labelColor: "#c98e7c",
};

const DARK_NO_LABEL_OIL_DISC: VinylDiscSpec = {
  label: "Custom Liquid",
  finish: "liquid",
  base: "#c4c9cf",
  secondary: "#0f1115",
  labelColor: "#c89648",
};

function makeMockCanvasCtx() {
  const createdCanvases: HTMLCanvasElement[] = [];
  const createdImageData = {
    data: new Uint8ClampedArray(192 * 192 * 4),
    width: 192,
    height: 192,
  };
  const offscreenCtx = {
    createImageData: vi.fn(() => createdImageData),
    putImageData: vi.fn(),
  };
  const origCreate = document.createElement.bind(document);
  const createSpy = vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
    const el = origCreate(tag);
    if (tag.toLowerCase() === "canvas") {
      createdCanvases.push(el as HTMLCanvasElement);
      vi.spyOn(el as HTMLCanvasElement, "getContext").mockReturnValue(
        offscreenCtx as unknown as CanvasRenderingContext2D,
      );
    }
    return el;
  });

  const targetCtx = {
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    clip: vi.fn(),
    stroke: vi.fn(),
    drawImage: vi.fn(),
    createLinearGradient: vi.fn(() => ({
      addColorStop: vi.fn(),
    })),
    imageSmoothingEnabled: false,
    imageSmoothingQuality: "low",
    strokeStyle: "",
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D;

  return { targetCtx, offscreenCtx, createdImageData, createdCanvases, createSpy };
}

function centerOfMass(seed: string): { cx: number; cy: number; count: number } {
  const p = __LIQUID_SIM_INTERNALS.getParticles(seed);
  if (!p) throw new Error(`missing sim for seed ${seed}`);
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < p.x.length; i++) {
    sx += p.x[i];
    sy += p.y[i];
  }
  return { cx: sx / p.x.length, cy: sy / p.x.length, count: p.x.length };
}

function mockNavigatorSpecs(specs: {
  hardwareConcurrency?: number;
  deviceMemory?: number;
  saveData?: boolean;
}) {
  const nav = navigator as unknown as Record<string, unknown>;
  const origDesc = {
    hardwareConcurrency: Object.getOwnPropertyDescriptor(navigator, "hardwareConcurrency"),
    deviceMemory: Object.getOwnPropertyDescriptor(navigator, "deviceMemory"),
    connection: Object.getOwnPropertyDescriptor(navigator, "connection"),
  };
  Object.defineProperty(nav, "hardwareConcurrency", {
    configurable: true,
    value: specs.hardwareConcurrency,
  });
  Object.defineProperty(nav, "deviceMemory", {
    configurable: true,
    value: specs.deviceMemory,
  });
  Object.defineProperty(nav, "connection", {
    configurable: true,
    value: specs.saveData === undefined ? undefined : { saveData: specs.saveData },
  });
  resetLiquidPerformanceTierCache();
  return () => {
    for (const [key, desc] of Object.entries(origDesc)) {
      if (desc) {
        Object.defineProperty(nav, key, desc);
      } else {
        delete nav[key];
      }
    }
    resetLiquidPerformanceTierCache();
  };
}

describe("liquidSim", () => {
  beforeEach(() => {
    resetLiquidSimRegistry();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetLiquidSimRegistry();
  });

  it("keeps all particles strictly contained inside the annular chamber", () => {
    const handle = acquireLiquidSim("containment-seed", CLEAR_WHITE_DISC);
    for (let i = 0; i < 240; i++) {
      handle.step(1 / 60);
    }
    const p = __LIQUID_SIM_INTERNALS.getParticles("containment-seed")!;
    expect(p.x.length).toBe(__LIQUID_SIM_INTERNALS.LIQUID_PARTICLE_COUNT);
    for (let i = 0; i < p.x.length; i++) {
      const r = Math.hypot(p.x[i], p.y[i]);
      expect(Number.isFinite(p.x[i])).toBe(true);
      expect(Number.isFinite(p.y[i])).toBe(true);
      expect(r).toBeGreaterThanOrEqual(__LIQUID_SIM_INTERNALS.R_PARTICLE_MIN - 1e-4);
      expect(r).toBeLessThanOrEqual(__LIQUID_SIM_INTERNALS.R_PARTICLE_MAX + 1e-4);
    }
    handle.release();
  });

  it("survives extreme drag acceleration impulses and NaN inputs with zero NaN state", () => {
    const handle = acquireLiquidSim("impulse-seed", MAGENTA_BLUE_DISC);
    handle.applyMotion({
      discAccelX: 1e7,
      discAccelY: -1e7,
      tiltDeg: 720,
      kickX: 999,
      kickY: -999,
    });
    handle.step(0.05);
    handle.applyMotion({
      discAccelX: Number.NaN,
      discAccelY: Number.POSITIVE_INFINITY,
      tiltDeg: Number.NaN,
      kickX: Number.NaN,
      kickY: Number.NEGATIVE_INFINITY,
    });
    handle.step(1 / 30);

    for (let i = 0; i < 60; i++) {
      handle.applyMotion({
        discAccelX: i % 2 === 0 ? 5000 : -5000,
        discAccelY: i % 3 === 0 ? 5000 : -5000,
      });
      handle.step(1 / 60);
    }

    const p = __LIQUID_SIM_INTERNALS.getParticles("impulse-seed")!;
    for (let i = 0; i < p.x.length; i++) {
      expect(Number.isFinite(p.x[i])).toBe(true);
      expect(Number.isFinite(p.y[i])).toBe(true);
      const r = Math.hypot(p.x[i], p.y[i]);
      expect(r).toBeGreaterThanOrEqual(__LIQUID_SIM_INTERNALS.R_PARTICLE_MIN - 1e-4);
      expect(r).toBeLessThanOrEqual(__LIQUID_SIM_INTERNALS.R_PARTICLE_MAX + 1e-4);
    }
    handle.release();
  });

  it("settles downward under gravity and climbs asymmetrically up the left wall under clockwise spin", () => {
    const handle = acquireLiquidSim("spin-climb-seed", CLEAR_WHITE_DISC);
    // Run ~2.5s of turntable spin: gravity pulls into bottom half (cy > 0), clockwise drag lifts left wall (cx < 0).
    for (let i = 0; i < 150; i++) {
      handle.step(1 / 60);
    }
    const com = centerOfMass("spin-climb-seed");
    expect(com.cy).toBeGreaterThan(0.15);
    expect(com.cx).toBeLessThan(-0.08);

    // Confirm high particles climbed above the center horizontal axis on the left side
    // and the radial distribution stays comfortably inside the annular chamber (not plastered to the outer rim).
    const p = __LIQUID_SIM_INTERNALS.getParticles("spin-climb-seed")!;
    let highLeftCount = 0;
    const radii: number[] = [];
    for (let i = 0; i < p.x.length; i++) {
      if (p.x[i] < -0.15 && p.y[i] < -0.12) {
        highLeftCount++;
      }
      radii.push(Math.hypot(p.x[i], p.y[i]));
    }
    expect(highLeftCount).toBeGreaterThan(6);
    radii.sort((a, b) => a - b);
    const meanRadius = radii.reduce((sum, r) => sum + r, 0) / radii.length;
    const medianRadius = radii[Math.floor(radii.length / 2)];
    expect(meanRadius).toBeGreaterThan(__LIQUID_SIM_INTERNALS.R_PARTICLE_MIN + 0.1);
    expect(meanRadius).toBeLessThan(__LIQUID_SIM_INTERNALS.R_PARTICLE_MAX - 0.1);
    expect(medianRadius).toBeLessThan(__LIQUID_SIM_INTERNALS.R_PARTICLE_MAX - 0.08);
    handle.release();
  });

  it("sloshes opposite to rightward disc acceleration via pushLiquidMotion", () => {
    const baseSeed = "slosh-base";
    const pushSeed = "slosh-pushed";
    const hBase = acquireLiquidSim(baseSeed, MAGENTA_BLUE_DISC);
    const hPush = acquireLiquidSim(pushSeed, MAGENTA_BLUE_DISC);

    for (let i = 0; i < 40; i++) {
      hBase.step(1 / 60);
      hPush.step(1 / 60);
    }
    // Strong rightward disc acceleration pushes liquid inertia left (-x).
    for (let i = 0; i < 12; i++) {
      pushLiquidMotion(pushSeed, { discAccelX: 22, discAccelY: 0 });
      hBase.step(1 / 60);
      hPush.step(1 / 60);
    }

    const comBase = centerOfMass(baseSeed);
    const comPush = centerOfMass(pushSeed);
    expect(comPush.cx).toBeLessThan(comBase.cx - 0.12);

    hBase.release();
    hPush.release();
  });

  it("uses the unified cohesive pocket physics across all liquid pressings", () => {
    const hClear = acquireLiquidSim("mode-clear", CLEAR_WHITE_DISC);
    const hGta = acquireLiquidSim("mode-gta", MAGENTA_BLUE_DISC);
    const hOilLabel = acquireLiquidSim("mode-oil-label", F1_OIL_DISC);
    const hOilDark = acquireLiquidSim("mode-oil-dark", DARK_NO_LABEL_OIL_DISC);

    expect(__LIQUID_SIM_INTERNALS.getParticles("mode-clear")!.x.length).toBe(
      __LIQUID_SIM_INTERNALS.LIQUID_PARTICLE_COUNT,
    );
    expect(__LIQUID_SIM_INTERNALS.getParticles("mode-gta")!.x.length).toBe(
      __LIQUID_SIM_INTERNALS.LIQUID_PARTICLE_COUNT,
    );
    expect(__LIQUID_SIM_INTERNALS.getParticles("mode-oil-label")!.x.length).toBe(
      __LIQUID_SIM_INTERNALS.LIQUID_PARTICLE_COUNT,
    );
    expect(__LIQUID_SIM_INTERNALS.getParticles("mode-oil-dark")!.x.length).toBe(
      __LIQUID_SIM_INTERNALS.LIQUID_PARTICLE_COUNT,
    );

    hClear.release();
    hGta.release();
    hOilLabel.release();
    hOilDark.release();

    // Stepping different pressings from identical seeds produces identical particle trajectories.
    resetLiquidSimRegistry();
    const sharedSeed = "unified-determinism-seed";
    const hGtaRun = acquireLiquidSim(sharedSeed, MAGENTA_BLUE_DISC);
    for (let i = 0; i < 90; i++) {
      hGtaRun.step(1 / 60);
    }
    const gtaParticles = __LIQUID_SIM_INTERNALS.getParticles(sharedSeed)!;
    const gtaX = Array.from(gtaParticles.x);
    const gtaY = Array.from(gtaParticles.y);
    hGtaRun.release();

    resetLiquidSimRegistry();
    const hF1Run = acquireLiquidSim(sharedSeed, F1_OIL_DISC);
    for (let i = 0; i < 90; i++) {
      hF1Run.step(1 / 60);
    }
    const f1Particles = __LIQUID_SIM_INTERNALS.getParticles(sharedSeed)!;
    expect(Array.from(f1Particles.x)).toEqual(gtaX);
    expect(Array.from(f1Particles.y)).toEqual(gtaY);
    hF1Run.release();
  });

  it("preserves live particle state across release and re-acquire within grace period, including disc color updates", () => {
    vi.useFakeTimers();
    const seed = "registry-handoff";
    const h1 = acquireLiquidSim(seed, CLEAR_WHITE_DISC);
    for (let i = 0; i < 90; i++) {
      h1.step(1 / 60);
    }
    const before = __LIQUID_SIM_INTERNALS.getParticles(seed)!;
    const xSnap = Array.from(before.x);
    const ySnap = Array.from(before.y);

    // Double release should be safe and only drop refCount once.
    h1.release();
    h1.release();

    // Within 400ms grace period, acquiring again with a different disc palette resumes the exact same state.
    vi.advanceTimersByTime(150);
    expect(__LIQUID_SIM_INTERNALS.getRegistrySize()).toBe(1);
    const h2 = acquireLiquidSim(seed, F1_OIL_DISC);
    const after = __LIQUID_SIM_INTERNALS.getParticles(seed)!;
    expect(Array.from(after.x)).toEqual(xSnap);
    expect(Array.from(after.y)).toEqual(ySnap);

    // Release and let grace period expire -> registry entry cleaned up.
    h2.release();
    vi.advanceTimersByTime(__LIQUID_SIM_INTERNALS.GRACE_PERIOD_MS + 10);
    expect(__LIQUID_SIM_INTERNALS.getRegistrySize()).toBe(0);
  });

  it("renders static reduced-motion frames deterministically without polluting live registry and disposes offscreen canvas", () => {
    const { targetCtx, offscreenCtx, createdImageData, createdCanvases } = makeMockCanvasCtx();
    renderStaticLiquidFrame(targetCtx, 320, "static-seed", F1_OIL_DISC);

    expect(__LIQUID_SIM_INTERNALS.getRegistrySize()).toBe(0);
    expect(offscreenCtx.putImageData).toHaveBeenCalledTimes(1);
    expect(targetCtx.drawImage).toHaveBeenCalledTimes(1);
    expect(createdCanvases[0].width).toBe(0);
    expect(createdCanvases[0].height).toBe(0);

    // Verify annular pixels received non-zero alpha while center label stayed transparent.
    const centerIdx = (96 * 192 + 96) * 4 + 3;
    const rimIdx = (172 * 192 + 96) * 4 + 3;
    expect(createdImageData.data[centerIdx]).toBe(0);
    expect(createdImageData.data[rimIdx]).toBeGreaterThan(0);

    // Ensure repeated calls produce identical pixel output.
    const firstSnap = Uint8ClampedArray.from(createdImageData.data);
    renderStaticLiquidFrame(targetCtx, 320, "static-seed", F1_OIL_DISC);
    expect(createdImageData.data).toEqual(firstSnap);
  });

  it("updates tilt gravity direction cleanly", () => {
    const hLeft = acquireLiquidSim("tilt-left", CLEAR_WHITE_DISC);
    const hRight = acquireLiquidSim("tilt-right", CLEAR_WHITE_DISC);
    hLeft.applyMotion({ discAccelX: 0, discAccelY: 0, tiltDeg: -40 });
    hRight.applyMotion({ discAccelX: 0, discAccelY: 0, tiltDeg: 40 });
    for (let i = 0; i < 80; i++) {
      hLeft.step(1 / 60);
      hRight.step(1 / 60);
    }
    const comLeft = centerOfMass("tilt-left");
    const comRight = centerOfMass("tilt-right");
    expect(comRight.cx).toBeGreaterThan(comLeft.cx + 0.15);
    hLeft.release();
    hRight.release();
  });

  it("flips liquid particles horizontally across the Y-axis and tumbles back under gravity", () => {
    const seed = "flip-mirror-seed";
    const handle = acquireLiquidSim(seed, MAGENTA_BLUE_DISC);
    for (let i = 0; i < 150; i++) {
      handle.step(1 / 60);
    }
    const comBefore = centerOfMass(seed);
    expect(comBefore.cx).toBeLessThan(-0.2);

    flipLiquidSim(seed, 1);

    const comAfter = centerOfMass(seed);
    expect(Math.abs(comAfter.cx + comBefore.cx)).toBeLessThan(1e-4);
    expect(comAfter.cx).toBeGreaterThan(0.2);
    expect(Math.abs(comAfter.cy - comBefore.cy)).toBeLessThan(1e-4);

    const p = __LIQUID_SIM_INTERNALS.getParticles(seed)!;
    for (let i = 0; i < p.x.length; i++) {
      const r = Math.hypot(p.x[i], p.y[i]);
      expect(Number.isFinite(p.x[i])).toBe(true);
      expect(Number.isFinite(p.y[i])).toBe(true);
      expect(r).toBeGreaterThanOrEqual(__LIQUID_SIM_INTERNALS.R_PARTICLE_MIN - 1e-4);
      expect(r).toBeLessThanOrEqual(__LIQUID_SIM_INTERNALS.R_PARTICLE_MAX + 1e-4);
    }

    for (let i = 0; i < 180; i++) {
      handle.step(1 / 60);
    }
    const comSettled = centerOfMass(seed);
    expect(comSettled.cx).toBeLessThan(-0.1);
    expect(comSettled.cy).toBeGreaterThan(0.1);
    handle.release();
  });

  it("mirrors static reduced-motion liquid alpha horizontally when mirrorX is true", () => {
    const { targetCtx, createdImageData } = makeMockCanvasCtx();
    renderStaticLiquidFrame(targetCtx, 320, "static-mirror-seed", MAGENTA_BLUE_DISC, false);
    const unmirrored = Uint8ClampedArray.from(createdImageData.data);

    renderStaticLiquidFrame(targetCtx, 320, "static-mirror-seed", MAGENTA_BLUE_DISC, true);
    const mirrored = Uint8ClampedArray.from(createdImageData.data);

    // Compare mirrored alpha values across the annular chamber (horizontal reflection x -> 191 - x)
    // and verify the opaque liquid mass centroid reflects cleanly across the Y-axis.
    let diffFromSelf = 0;
    let maxMirrorDelta = 0;
    let uSum = 0;
    let uCx = 0;
    let uCy = 0;
    let mSum = 0;
    let mCx = 0;
    let mCy = 0;
    for (let gy = 0; gy < 192; gy++) {
      for (let gx = 0; gx < 192; gx++) {
        const aIdx = (gy * 192 + gx) * 4 + 3;
        const mIdx = (gy * 192 + (191 - gx)) * 4 + 3;
        const ua = unmirrored[aIdx];
        const ma = mirrored[aIdx];
        diffFromSelf += Math.abs(ua - ma);
        const delta = Math.abs(ua - mirrored[mIdx]);
        if (delta > maxMirrorDelta) maxMirrorDelta = delta;
        if (ua > 180) {
          uSum += ua;
          uCx += (gx - 95.5) * ua;
          uCy += (gy - 95.5) * ua;
        }
        if (ma > 180) {
          mSum += ma;
          mCx += (gx - 95.5) * ma;
          mCy += (gy - 95.5) * ma;
        }
      }
    }
    expect(diffFromSelf).toBeGreaterThan(1000);
    // Frosted acrylic chamber diagonal sheen is fixed in screen space while the liquid mass mirrors horizontally.
    expect(maxMirrorDelta).toBeLessThanOrEqual(30);
    expect(uSum).toBeGreaterThan(0);
    expect(mSum).toBeGreaterThan(0);
    expect(Math.abs(mCx / mSum + uCx / uSum)).toBeLessThan(0.5);
    expect(Math.abs(mCy / mSum - uCy / uSum)).toBeLessThan(0.5);
  });

  it("deduplicates physics steps per rAF frame across multiple handles sharing a seed", () => {
    const sharedSeed = "shared-dedupe-seed";
    const hA = acquireLiquidSim(sharedSeed, MAGENTA_BLUE_DISC);
    const hB = acquireLiquidSim(sharedSeed, MAGENTA_BLUE_DISC);

    for (let f = 0; f < 60; f++) {
      const now = 1000 + f * 16;
      hA.stepAt(now, 1 / 60);
      hB.stepAt(now + 1.5, 1 / 60);
    }
    const pShared = __LIQUID_SIM_INTERNALS.getParticles(sharedSeed)!;
    const sharedX = Array.from(pShared.x);
    const sharedY = Array.from(pShared.y);
    hA.release();
    hB.release();

    resetLiquidSimRegistry();
    const hSingle = acquireLiquidSim(sharedSeed, MAGENTA_BLUE_DISC);
    for (let f = 0; f < 60; f++) {
      hSingle.stepAt(1000 + f * 16, 1 / 60);
    }
    const pSingle = __LIQUID_SIM_INTERNALS.getParticles(sharedSeed)!;
    expect(sharedX).toEqual(Array.from(pSingle.x));
    expect(sharedY).toEqual(Array.from(pSingle.y));
    hSingle.release();
  });

  it("detects hardware performance tiers accurately from browser signals", () => {
    // High-spec desktop / tablet
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 8, deviceMemory: 8 })).toBe("high");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 12 })).toBe("high");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 8, coarsePointer: true })).toBe("high");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 6, deviceMemory: 8 })).toBe("high");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 6, deviceMemory: 6 })).toBe("high");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 6 })).toBe("high");

    // Mid-range / unknown specs
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 6, deviceMemory: 4 })).toBe("balanced");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 4 })).toBe("balanced");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 4, deviceMemory: 4 })).toBe("balanced");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 4, deviceMemory: 8 })).toBe("balanced");
    expect(detectLiquidPerformanceTier({})).toBe("balanced");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 0, deviceMemory: -1 })).toBe("balanced");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: Number.NaN, deviceMemory: Number.POSITIVE_INFINITY })).toBe("balanced");

    // Constrained devices
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 16, deviceMemory: 32, saveData: true })).toBe("low");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 2, deviceMemory: 8 })).toBe("low");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 1 })).toBe("low");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 8, deviceMemory: 2 })).toBe("low");
    expect(detectLiquidPerformanceTier({ deviceMemory: 1 })).toBe("low");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 4, deviceMemory: 3 })).toBe("low");
    expect(detectLiquidPerformanceTier({ hardwareConcurrency: 4, deviceMemory: 2 })).toBe("low");
  });

  it("paces active and idle liquid according to all 3 hardware tiers and wakes on playback, pushLiquidMotion, or flipLiquidSim", () => {
    const cases: Array<{
      tier: "high" | "balanced" | "low";
      specs: { hardwareConcurrency?: number; deviceMemory?: number; saveData?: boolean };
    }> = [
      { tier: "high", specs: { hardwareConcurrency: 8, deviceMemory: 8 } },
      { tier: "balanced", specs: { hardwareConcurrency: 4, deviceMemory: 4 } },
      { tier: "low", specs: { hardwareConcurrency: 2, deviceMemory: 2 } },
    ];

    for (const { tier, specs } of cases) {
      resetLiquidSimRegistry();
      const restore = mockNavigatorSpecs(specs);
      try {
        const seed = `idle-pace-wake-${tier}`;
        const handle = acquireLiquidSim(seed, MAGENTA_BLUE_DISC);
        const onWake = vi.fn();
        const unsub = handle.subscribeWake(onWake);
        const expected = LIQUID_TIER_INTERVALS[tier];

        expect(handle.getEffectivePerformanceTier()).toBe(tier);
        // Initially active window
        expect(handle.getTargetFrameIntervalMs()).toBe(expected.activeMs);
        expect(handle.getTargetFrameIntervalMs(true)).toBe(expected.activeMs);
        expect(handle.isIdleSettled()).toBe(false);

        // Advance past active window (~1.5s) -> tier-specific idle interval
        for (let i = 0; i < 90; i++) {
          handle.step(1 / 60);
        }
        expect(handle.getTargetFrameIntervalMs()).toBe(expected.idleMs);
        expect(handle.getTargetFrameIntervalMs(true)).toBe(expected.activeMs);
        expect(handle.isIdleSettled()).toBe(false);
        expect(handle.getKineticEnergy()).toBeGreaterThan(0);

        // Advance well past old 5.5s freeze horizon (~10s total) -> stays smoothly alive
        for (let i = 0; i < 510; i++) {
          handle.step(1 / 60);
        }
        expect(handle.isIdleSettled()).toBe(false);
        expect(handle.getTargetFrameIntervalMs()).toBe(expected.idleMs);
        expect(handle.getKineticEnergy()).toBeGreaterThan(0);

        // pushLiquidMotion wakes immediately back into tier active interval
        pushLiquidMotion(seed, { discAccelX: 4, discAccelY: 0, kickX: 0.4 });
        expect(onWake).toHaveBeenCalledTimes(1);
        expect(handle.isIdleSettled()).toBe(false);
        expect(handle.getTargetFrameIntervalMs()).toBe(expected.activeMs);

        // Return to idle pacing, then verify flipLiquidSim wakes immediately too
        for (let i = 0; i < 180; i++) {
          handle.step(1 / 60);
        }
        expect(handle.getTargetFrameIntervalMs()).toBe(expected.idleMs);
        flipLiquidSim(seed, 1, true);
        expect(onWake).toHaveBeenCalledTimes(2);
        expect(handle.isIdleSettled()).toBe(false);
        expect(handle.getTargetFrameIntervalMs()).toBe(expected.activeMs);

        unsub();
        handle.release();
      } finally {
        restore();
      }
    }
  });

  it("self-throttles on sustained frame cost, ignores single GC spikes, and recovers with hysteresis without exceeding baseTier", () => {
    const restoreHigh = mockNavigatorSpecs({ hardwareConcurrency: 8, deviceMemory: 8 });
    try {
      const hSpike = acquireLiquidSim("gc-spike-seed", MAGENTA_BLUE_DISC);
      expect(hSpike.getEffectivePerformanceTier()).toBe("high");
      // Single GC pause at 40ms must not downgrade
      hSpike.reportFrameCost(40);
      expect(hSpike.getEffectivePerformanceTier()).toBe("high");
      // Ignore non-finite samples
      hSpike.reportFrameCost(Number.NaN);
      hSpike.reportFrameCost(Number.POSITIVE_INFINITY);
      // Following fast frames decay EMA cleanly below downgrade threshold before sample 8
      for (let i = 0; i < 7; i++) {
        hSpike.reportFrameCost(2.0);
      }
      expect(hSpike.getEffectivePerformanceTier()).toBe("high");
      hSpike.release();

      // Sustained ~10ms frames step down from high -> balanced (sample 8 crosses 7.5ms)
      const hStep = acquireLiquidSim("step-down-seed", MAGENTA_BLUE_DISC);
      for (let i = 0; i < 8; i++) {
        hStep.reportFrameCost(10);
      }
      expect(hStep.getEffectivePerformanceTier()).toBe("balanced");
      expect(hStep.getTargetFrameIntervalMs(true)).toBe(LIQUID_TIER_INTERVALS.balanced.activeMs);

      // Recovery balanced -> high requires 45 consecutive fast frames once EMA < 4.0ms
      for (let i = 0; i < 40; i++) {
        hStep.reportFrameCost(1.5);
      }
      // Still balanced before hold count reaches 45 (EMA took several frames to fall below 4.0ms)
      expect(hStep.getEffectivePerformanceTier()).toBe("balanced");
      let promotedAt = -1;
      for (let i = 0; i < 30; i++) {
        hStep.reportFrameCost(1.5);
        if (hStep.getEffectivePerformanceTier() === "high" && promotedAt === -1) {
          promotedAt = i;
        }
      }
      expect(promotedAt).toBeGreaterThanOrEqual(0);
      expect(hStep.getEffectivePerformanceTier()).toBe("high");

      // Fast frames never push above baseTier
      for (let i = 0; i < 100; i++) {
        hStep.reportFrameCost(0.5);
      }
      expect(hStep.getEffectivePerformanceTier()).toBe("high");

      // Sustained ~14ms frames drop directly to low
      for (let i = 0; i < 12; i++) {
        hStep.reportFrameCost(14);
      }
      expect(hStep.getEffectivePerformanceTier()).toBe("low");
      expect(hStep.getTargetFrameIntervalMs(true)).toBe(LIQUID_TIER_INTERVALS.low.activeMs);

      // Recovering from low with 1.5ms frames promotes low -> balanced first, then balanced -> high
      let sawBalanced = false;
      let sawHigh = false;
      for (let i = 0; i < 120; i++) {
        hStep.reportFrameCost(1.5);
        const cur = hStep.getEffectivePerformanceTier();
        if (cur === "balanced") sawBalanced = true;
        if (sawBalanced && cur === "high") sawHigh = true;
      }
      expect(sawBalanced).toBe(true);
      expect(sawHigh).toBe(true);

      // Verify exact 45-frame hold hysteresis once EMA drops below 4.0ms
      const hHold = acquireLiquidSim("hold-exact-seed", MAGENTA_BLUE_DISC);
      let ema = 2.0;
      for (let i = 0; i < 8; i++) {
        hHold.reportFrameCost(10);
        ema = ema * 0.85 + 10 * 0.15;
      }
      expect(hHold.getEffectivePerformanceTier()).toBe("balanced");
      // Step until EMA crosses below 4.0ms and count exact hold frames
      let holdFrames = 0;
      while (ema >= __LIQUID_SIM_INTERNALS.WORK_RECOVER_HIGH_MS) {
        hHold.reportFrameCost(1.5);
        ema = ema * 0.85 + 1.5 * 0.15;
        if (ema < __LIQUID_SIM_INTERNALS.WORK_RECOVER_HIGH_MS) {
          holdFrames = 1;
        }
      }
      expect(hHold.getEffectivePerformanceTier()).toBe("balanced");
      // First 43 more frames (44 total < 4.0ms) must stay balanced
      for (let i = holdFrames; i < __LIQUID_SIM_INTERNALS.WORK_RECOVER_HOLD_FRAMES - 1; i++) {
        hHold.reportFrameCost(1.5);
        expect(hHold.getEffectivePerformanceTier()).toBe("balanced");
      }
      // 45th frame promotes to high
      hHold.reportFrameCost(1.5);
      expect(hHold.getEffectivePerformanceTier()).toBe("high");
      hHold.release();
      hStep.release();
    } finally {
      restoreHigh();
    }

    // Balanced baseTier never promotes above balanced even with 100 fast frames
    const restoreBalanced = mockNavigatorSpecs({ hardwareConcurrency: 4, deviceMemory: 4 });
    try {
      const hBal = acquireLiquidSim("balanced-cap-seed", MAGENTA_BLUE_DISC);
      expect(hBal.getEffectivePerformanceTier()).toBe("balanced");
      for (let i = 0; i < 12; i++) {
        hBal.reportFrameCost(14);
      }
      expect(hBal.getEffectivePerformanceTier()).toBe("low");
      for (let i = 0; i < 120; i++) {
        hBal.reportFrameCost(1.0);
      }
      expect(hBal.getEffectivePerformanceTier()).toBe("balanced");
      hBal.release();
    } finally {
      restoreBalanced();
    }
  });

  it("steps cleanly at 120Hz (8.33ms ticks) with strict annular containment and finite stability", () => {
    const seed = "hz-120-stability-seed";
    const handle = acquireLiquidSim(seed, CLEAR_WHITE_DISC);
    const p = __LIQUID_SIM_INTERNALS.getParticles(seed)!;

    let prevX = p.x[0];
    let prevY = p.y[0];
    let movedTicks = 0;
    const totalTicks = 240;

    for (let i = 0; i < totalTicks; i++) {
      const nowMs = 1000 + i * (1000 / 120);
      handle.stepAt(nowMs, 1 / 120);
      if (p.x[0] !== prevX || p.y[0] !== prevY) {
        movedTicks += 1;
      }
      prevX = p.x[0];
      prevY = p.y[0];

      for (let j = 0; j < p.x.length; j++) {
        expect(Number.isFinite(p.x[j])).toBe(true);
        expect(Number.isFinite(p.y[j])).toBe(true);
        const r = Math.hypot(p.x[j], p.y[j]);
        expect(r).toBeGreaterThanOrEqual(__LIQUID_SIM_INTERNALS.R_PARTICLE_MIN - 1e-4);
        expect(r).toBeLessThanOrEqual(__LIQUID_SIM_INTERNALS.R_PARTICLE_MAX + 1e-4);
      }
    }

    // Every 8.33ms tick after the first must actually advance physics (dedupe guard is 2.5ms)
    expect(movedTicks).toBeGreaterThan(totalTicks - 5);
    handle.release();
  });

  it("renderLiquidSimFrame synchronously paints the active sim onto a canvas without stepping physics", () => {
    const seed = "sync-reveal-frame-seed";
    const handle = acquireLiquidSim(seed, F1_OIL_DISC);
    handle.step(1 / 60);

    const beforeX = Float32Array.from(__LIQUID_SIM_INTERNALS.getParticles(seed)!.x);
    const beforeY = Float32Array.from(__LIQUID_SIM_INTERNALS.getParticles(seed)!.y);

    const drawImage = vi.fn();
    const clearRect = vi.fn();
    const mockCtx = {
      clearRect,
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      clip: vi.fn(),
      stroke: vi.fn(),
      drawImage,
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      createImageData: vi.fn(() => ({
        data: new Uint8ClampedArray(192 * 192 * 4),
        width: 192,
        height: 192,
      })),
      putImageData: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(mockCtx);
    try {
      const target = document.createElement("canvas");
      target.width = 384;
      target.height = 384;

      expect(renderLiquidSimFrame(seed, target)).toBe(true);
      expect(clearRect).toHaveBeenCalledWith(0, 0, 384, 384);
      expect(drawImage).toHaveBeenCalledTimes(1);

      // Physics state must NOT advance on a pure handoff repaint
      const after = __LIQUID_SIM_INTERNALS.getParticles(seed)!;
      expect(Array.from(after.x)).toEqual(Array.from(beforeX));
      expect(Array.from(after.y)).toEqual(Array.from(beforeY));

      // Missing seed or zero-sized canvas returns false safely
      expect(renderLiquidSimFrame("nonexistent-seed", target)).toBe(false);
      target.width = 0;
      expect(renderLiquidSimFrame(seed, target)).toBe(false);
      expect(renderLiquidSimFrame(seed, null)).toBe(false);
    } finally {
      getContextSpy.mockRestore();
      handle.release();
    }
  });
});
