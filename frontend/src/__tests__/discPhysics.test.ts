import { describe, expect, it } from "vitest";
import {
  applyCrateShake,
  clampVelocity,
  computeAdaptiveDiscRadius,
  computeKineticEnergy,
  DEFAULT_GRAVITY_Y,
  DEFAULT_MAX_SPEED,
  MAX_NORMAL_OMEGA,
  spawnBodiesForCrate,
  stepDiscPhysics,
  type DiscBody,
} from "../lib/discPhysics";

describe("discPhysics", () => {
  it("settles bodies under gravity strictly inside bounds with no NaN", () => {
    const bounds = { width: 800, height: 480 };
    const specs = Array.from({ length: 24 }, (_, i) => ({
      id: `disc-${i}`,
      releaseId: i + 1,
      discIdx: 0,
      finishBucket: "Splatter",
    }));
    const bodies = spawnBodiesForCrate(specs, bounds, { seedOffset: 42 });

    let elapsedMs = 0;
    for (let i = 0; i < 240; i++) {
      elapsedMs += 1000 / 60;
      stepDiscPhysics(
        bodies,
        bounds,
        { gx: 0, gy: DEFAULT_GRAVITY_Y, zeroG: false, elapsedMs },
        1 / 60,
      );
    }

    for (const b of bodies) {
      expect(b.spawned).toBe(true);
      expect(Number.isFinite(b.x)).toBe(true);
      expect(Number.isFinite(b.y)).toBe(true);
      expect(Number.isFinite(b.vx)).toBe(true);
      expect(Number.isFinite(b.vy)).toBe(true);
      expect(Number.isFinite(b.angle)).toBe(true);
      expect(b.x).toBeGreaterThanOrEqual(b.r - 0.01);
      expect(b.x).toBeLessThanOrEqual(bounds.width - b.r + 0.01);
      expect(b.y).toBeGreaterThanOrEqual(b.r - 0.01);
      expect(b.y).toBeLessThanOrEqual(bounds.height - b.r + 0.01);
    }
    // Average disc should rest in lower half of the crate
    const avgY = bodies.reduce((acc, b) => acc + b.y, 0) / bodies.length;
    expect(avgY).toBeGreaterThan(bounds.height * 0.55);
  });

  it("separates overlapping circles", () => {
    const bounds = { width: 400, height: 400 };
    const bodies: DiscBody[] = [
      {
        id: "a",
        releaseId: 1,
        discIdx: 0,
        x: 200,
        y: 200,
        vx: 0,
        vy: 0,
        r: 30,
        angle: 0,
        omega: 0,
        mass: 1,
        invMass: 1,
        finishBucket: "Splatter",
        grabbed: false,
        spawnDelayMs: 0,
        spawned: true,
      },
      {
        id: "b",
        releaseId: 2,
        discIdx: 0,
        x: 204,
        y: 200,
        vx: 0,
        vy: 0,
        r: 30,
        angle: 0,
        omega: 0,
        mass: 1,
        invMass: 1,
        finishBucket: "Splatter",
        grabbed: false,
        spawnDelayMs: 0,
        spawned: true,
      },
    ];

    for (let i = 0; i < 6; i++) {
      stepDiscPhysics(bodies, bounds, { gx: 0, gy: 0, zeroG: true }, 1 / 60);
    }

    const dist = Math.hypot(bodies[1].x - bodies[0].x, bodies[1].y - bodies[0].y);
    expect(dist).toBeGreaterThan(58);
  });

  it("increases kinetic energy when applying crate shake", () => {
    const bounds = { width: 640, height: 420 };
    const bodies = spawnBodiesForCrate(
      Array.from({ length: 12 }, (_, i) => ({
        id: `s-${i}`,
        releaseId: i + 1,
        discIdx: 0,
        finishBucket: "Liquid-Filled",
      })),
      bounds,
      { reducedMotion: true, seedOffset: 7 },
    );

    const beforeKe = computeKineticEnergy(bodies);
    expect(beforeKe).toBe(0);
    applyCrateShake(bodies, 999);
    const afterKe = computeKineticEnergy(bodies);
    expect(afterKe).toBeGreaterThan(500_000);
  });

  it("keeps discs floating with zero downward drift in Zero-G", () => {
    const bounds = { width: 500, height: 400 };
    const bodies: DiscBody[] = [
      {
        id: "z-1",
        releaseId: 1,
        discIdx: 0,
        x: 250,
        y: 160,
        vx: 0,
        vy: 0,
        r: 28,
        angle: 0,
        omega: 0,
        mass: 1,
        invMass: 1,
        finishBucket: "Translucent / Clear",
        grabbed: false,
        spawnDelayMs: 0,
        spawned: true,
      },
    ];

    for (let i = 0; i < 90; i++) {
      stepDiscPhysics(bodies, bounds, { gx: 0, gy: DEFAULT_GRAVITY_Y, zeroG: true }, 1 / 60);
    }

    expect(bodies[0].y).toBeCloseTo(160, 4);
    expect(bodies[0].vy).toBe(0);
  });

  it("clamps fling velocities to the maximum speed cap", () => {
    const fast = clampVelocity(3000, -4000, DEFAULT_MAX_SPEED);
    expect(Math.hypot(fast.vx, fast.vy)).toBeCloseTo(DEFAULT_MAX_SPEED, 3);

    const bounds = { width: 900, height: 600 };
    const bodies: DiscBody[] = [
      {
        id: "f-1",
        releaseId: 1,
        discIdx: 0,
        x: 450,
        y: 300,
        vx: 5000,
        vy: 5000,
        r: 25,
        angle: 0,
        omega: 0,
        mass: 1,
        invMass: 1,
        finishBucket: "Solid Colored",
        grabbed: false,
        spawnDelayMs: 0,
        spawned: true,
      },
    ];

    const res = stepDiscPhysics(bodies, bounds, { gx: 0, gy: 0, zeroG: true }, 1 / 60);
    expect(res.maxSpeedObserved).toBeLessThanOrEqual(DEFAULT_MAX_SPEED + 0.01);
  });

  it("adapts disc radius cleanly to item count and crate dimensions", () => {
    const smallSet = computeAdaptiveDiscRadius(1080, 500, 14);
    const medSet = computeAdaptiveDiscRadius(1080, 500, 76);
    const largeSet = computeAdaptiveDiscRadius(1080, 500, 113);
    expect(smallSet).toBeGreaterThan(medSet);
    expect(medSet).toBeGreaterThan(largeSet);
    expect(smallSet).toBeLessThanOrEqual(44);
    expect(largeSet).toBeGreaterThanOrEqual(13);
  });

  it("settles a stacked pile of 20 discs with low spin and enters sleep within 240 frames", () => {
    const bounds = { width: 520, height: 460 };
    const specs = Array.from({ length: 20 }, (_, i) => ({
      id: `pile-${i}`,
      releaseId: i + 1,
      discIdx: 0,
      finishBucket: "Splatter",
    }));
    const bodies = spawnBodiesForCrate(specs, bounds, { seedOffset: 17 });

    // Confirm non-reduced-motion spawn stays near upper edge with 0..380ms stagger
    for (const b of bodies) {
      expect(b.y).toBeGreaterThanOrEqual(b.r + 4 - 0.01);
      expect(b.y).toBeLessThanOrEqual(Math.max(b.r + 4, Math.min(bounds.height * 0.22, b.r * 2.2)) + 0.01);
      expect(b.spawnDelayMs).toBeGreaterThanOrEqual(0);
      expect(b.spawnDelayMs).toBeLessThanOrEqual(380);
    }

    let elapsedMs = 0;
    let lastResult = stepDiscPhysics(
      bodies,
      bounds,
      { gx: 0, gy: DEFAULT_GRAVITY_Y, zeroG: false, elapsedMs },
      1 / 60,
    );
    for (let i = 1; i < 240; i++) {
      elapsedMs += 1000 / 60;
      lastResult = stepDiscPhysics(
        bodies,
        bounds,
        { gx: 0, gy: DEFAULT_GRAVITY_Y, zeroG: false, elapsedMs },
        1 / 60,
      );
    }

    const maxAbsOmega = Math.max(...bodies.map((b) => Math.abs(b.omega)));
    expect(maxAbsOmega).toBeLessThan(0.25);
    expect(lastResult.sleeping).toBe(true);
  });

  it("reduces angular magnitude when a spinning disc collides with a resting disc", () => {
    const bounds = { width: 600, height: 400 };
    const bodies: DiscBody[] = [
      {
        id: "spinner",
        releaseId: 1,
        discIdx: 0,
        x: 200,
        y: 200,
        vx: 120,
        vy: 0,
        r: 30,
        angle: 0,
        omega: 5,
        mass: 1,
        invMass: 1,
        finishBucket: "Solid Colored",
        grabbed: false,
        spawnDelayMs: 0,
        spawned: true,
      },
      {
        id: "resting",
        releaseId: 2,
        discIdx: 0,
        x: 259,
        y: 200,
        vx: 0,
        vy: 0,
        r: 30,
        angle: 0,
        omega: 0,
        mass: 1,
        invMass: 1,
        finishBucket: "Solid Colored",
        grabbed: false,
        spawnDelayMs: 0,
        spawned: true,
      },
    ];

    stepDiscPhysics(bodies, bounds, { gx: 0, gy: 0, zeroG: true }, 1 / 60);

    expect(Math.abs(bodies[0].omega)).toBeLessThan(5);
    expect(Math.abs(bodies[0].omega)).toBeLessThan(4.95);
    expect(Math.abs(bodies[1].omega)).toBeGreaterThan(0);
    expect(Math.abs(bodies[1].omega)).toBeLessThan(5);
  });

  it("damps spin calmly while held and bounds normal vinyl spin within MAX_NORMAL_OMEGA", () => {
    const bounds = { width: 600, height: 420 };
    const bodies: DiscBody[] = [
      {
        id: "held-1",
        releaseId: 1,
        discIdx: 0,
        x: 300,
        y: 200,
        vx: 0,
        vy: 0,
        r: 28,
        angle: 0,
        omega: 5.5,
        mass: 1,
        invMass: 1,
        finishBucket: "Splatter",
        grabbed: true,
        spawnDelayMs: 0,
        spawned: true,
        throwArmed: true,
      },
    ];

    const dt = 1 / 60;
    for (let i = 0; i < 60; i++) {
      stepDiscPhysics(
        bodies,
        bounds,
        {
          gx: 0,
          gy: DEFAULT_GRAVITY_Y,
          zeroG: false,
          grabTarget: { id: "held-1", x: 300, y: 200 },
        },
        dt,
      );
    }

    expect(Math.abs(bodies[0].omega)).toBeLessThan(0.2);
    expect(bodies[0].throwArmed).toBe(false);
  });

  it("keeps 223 discs strictly in bounds with zero NaN and zero phantom blasts using the spatial hash grid", () => {
    const bounds = { width: 350, height: 380 };
    const r = computeAdaptiveDiscRadius(bounds.width, bounds.height, 223);
    expect(r).toBeGreaterThanOrEqual(9.5);
    expect(r).toBeLessThan(13);

    const specs = Array.from({ length: 223 }, (_, i) => ({
      id: `lp-${i}`,
      releaseId: Math.floor(i / 2) + 1,
      discIdx: i % 2,
      finishBucket: "Solid Colored",
    }));
    const bodies = spawnBodiesForCrate(specs, bounds, { seedOffset: 101 });

    let elapsedMs = 0;
    let totalBlasts = 0;
    for (let i = 0; i < 120; i++) {
      elapsedMs += 1000 / 60;
      const res = stepDiscPhysics(
        bodies,
        bounds,
        { gx: 0, gy: DEFAULT_GRAVITY_Y, zeroG: false, elapsedMs },
        1 / 60,
      );
      totalBlasts += res.blasts.length;
    }

    expect(totalBlasts).toBe(0);
    for (const b of bodies) {
      expect(b.spawned).toBe(true);
      expect(b.throwArmed).toBe(false);
      expect(Number.isFinite(b.x)).toBe(true);
      expect(Number.isFinite(b.y)).toBe(true);
      expect(Number.isFinite(b.vx)).toBe(true);
      expect(Number.isFinite(b.vy)).toBe(true);
      expect(Number.isFinite(b.omega)).toBe(true);
      expect(Math.abs(b.omega)).toBeLessThanOrEqual(MAX_NORMAL_OMEGA + 0.001);
      expect(b.x).toBeGreaterThanOrEqual(b.r - 0.01);
      expect(b.x).toBeLessThanOrEqual(bounds.width - b.r + 0.01);
      expect(b.y).toBeGreaterThanOrEqual(b.r - 0.01);
      expect(b.y).toBeLessThanOrEqual(bounds.height - b.r + 0.01);
    }

    // Confirm substantial pairwise separation (zero severe overlaps)
    let severeOverlaps = 0;
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const dist = Math.hypot(bodies[j].x - bodies[i].x, bodies[j].y - bodies[i].y);
        if (dist < (bodies[i].r + bodies[j].r) * 0.7) {
          severeOverlaps += 1;
        }
      }
    }
    expect(severeOverlaps).toBe(0);
  });

  it("never triggers phantom explosions during passive crate shake", () => {
    const bounds = { width: 640, height: 420 };
    const bodies = spawnBodiesForCrate(
      Array.from({ length: 16 }, (_, i) => ({
        id: `shake-${i}`,
        releaseId: i + 1,
        discIdx: 0,
        finishBucket: "Liquid-Filled",
      })),
      bounds,
      { reducedMotion: true, seedOffset: 11 },
    );

    applyCrateShake(bodies, 2026);
    let totalBlasts = 0;
    for (let i = 0; i < 60; i++) {
      const res = stepDiscPhysics(
        bodies,
        bounds,
        { gx: 0, gy: DEFAULT_GRAVITY_Y, zeroG: false },
        1 / 60,
      );
      totalBlasts += res.blasts.length;
    }

    expect(totalBlasts).toBe(0);
    expect(bodies.every((b) => !b.throwArmed)).toBe(true);
  });

  it("detonates a throwArmed disc on disc, floor, or wall impact, disarms it, and scales with explosionPower", () => {
    const runExplosion = (
      explosionPower: number,
      mode: "disc" | "floor" | "wall",
    ) => {
      const bounds = { width: 720, height: 460 };
      const r = 24;
      const bodies: DiscBody[] = [
        {
          id: "bomb",
          releaseId: 1,
          discIdx: 0,
          x: mode === "wall" ? bounds.width - r + 2 : 360,
          y: mode === "floor" ? bounds.height - r + 2 : 220,
          vx: mode === "wall" ? 780 : 0,
          vy: mode === "wall" ? 0 : 760,
          r,
          angle: 0,
          omega: 3,
          mass: 1,
          invMass: 1,
          finishBucket: "Splatter",
          grabbed: false,
          spawnDelayMs: 0,
          spawned: true,
          throwArmed: true,
        },
        {
          id: "bystander-1",
          releaseId: 2,
          discIdx: 0,
          x: mode === "disc" ? 360 : mode === "wall" ? bounds.width - r * 3.5 : 430,
          y: mode === "disc" ? 266 : mode === "floor" ? bounds.height - r : 220,
          vx: 0,
          vy: 0,
          r,
          angle: 0,
          omega: 0,
          mass: 1,
          invMass: 1,
          finishBucket: "Solid Colored",
          grabbed: false,
          spawnDelayMs: 0,
          spawned: true,
          throwArmed: false,
        },
        {
          id: "bystander-2",
          releaseId: 3,
          discIdx: 0,
          x: mode === "wall" ? bounds.width - 140 : 260,
          y: mode === "floor" ? bounds.height - r : 210,
          vx: 0,
          vy: 0,
          r,
          angle: 0,
          omega: 0,
          mass: 1,
          invMass: 1,
          finishBucket: "Liquid-Filled",
          grabbed: false,
          spawnDelayMs: 0,
          spawned: true,
          throwArmed: false,
        },
      ];

      const res = stepDiscPhysics(
        bodies,
        bounds,
        {
          gx: 0,
          gy: DEFAULT_GRAVITY_Y,
          zeroG: false,
          tuning: { explosionPower, throwThreshold: 500 },
        },
        1 / 60,
      );
      return { res, bomb: bodies[0], far: bodies[2], near: bodies[1] };
    };

    const soft = runExplosion(0.5, "disc");
    const huge = runExplosion(2.5, "disc");
    const floorHit = runExplosion(1.5, "floor");
    const wallHit = runExplosion(1.5, "wall");

    expect(soft.res.blasts.some((b) => b.kind === "explosion")).toBe(true);
    expect(soft.bomb.throwArmed).toBe(false);
    expect(soft.bomb.blastCooldownMs).toBeGreaterThan(0);
    expect(Math.abs(soft.near.omega)).toBeLessThanOrEqual(MAX_NORMAL_OMEGA + 0.001);

    expect(huge.res.blasts.some((b) => b.kind === "explosion")).toBe(true);
    expect(huge.bomb.throwArmed).toBe(false);
    const softSpeed = Math.hypot(soft.far.vx, soft.far.vy);
    const hugeSpeed = Math.hypot(huge.far.vx, huge.far.vy);
    expect(hugeSpeed).toBeGreaterThan(softSpeed * 1.4);

    expect(floorHit.res.blasts.some((b) => b.kind === "explosion")).toBe(true);
    expect(floorHit.bomb.throwArmed).toBe(false);
    expect(floorHit.bomb.vy).toBeLessThan(-350);

    expect(wallHit.res.blasts.some((b) => b.kind === "explosion")).toBe(true);
    expect(wallHit.bomb.throwArmed).toBe(false);
    expect(wallHit.bomb.vx).toBeLessThan(0);
  });

  it("auto-disarms throwArmed discs when speed drops below 0.55x throwThreshold", () => {
    const bounds = { width: 720, height: 460 };
    const slowBody: DiscBody = {
      id: "slow-armed",
      releaseId: 1,
      discIdx: 0,
      x: 360,
      y: 220,
      vx: 240,
      vy: 0,
      r: 24,
      angle: 0,
      omega: 0,
      mass: 1,
      invMass: 1,
      finishBucket: "Splatter",
      grabbed: false,
      spawnDelayMs: 0,
      spawned: true,
      throwArmed: true,
    };
    const neighbor: DiscBody = {
      id: "slow-neighbor",
      releaseId: 2,
      discIdx: 0,
      x: 406,
      y: 220,
      vx: 0,
      vy: 0,
      r: 24,
      angle: 0,
      omega: 0,
      mass: 1,
      invMass: 1,
      finishBucket: "Solid Colored",
      grabbed: false,
      spawnDelayMs: 0,
      spawned: true,
      throwArmed: false,
    };

    // 240 < 500 * 0.55 (= 275) => disarms immediately before collision
    const res = stepDiscPhysics(
      [slowBody, neighbor],
      bounds,
      { gx: 0, gy: 0, zeroG: true, tuning: { throwThreshold: 500 } },
      1 / 60,
    );
    expect(slowBody.throwArmed).toBe(false);
    expect(res.blasts).toHaveLength(0);

    // Disc flung upward fast disarms near the apex as gravity slows it below 0.55 * threshold
    const lobbed: DiscBody = {
      id: "lob",
      releaseId: 3,
      discIdx: 0,
      x: 200,
      y: 420,
      vx: 0,
      vy: -600,
      r: 22,
      angle: 0,
      omega: 0,
      mass: 1,
      invMass: 1,
      finishBucket: "Liquid-Filled",
      grabbed: false,
      spawnDelayMs: 0,
      spawned: true,
      throwArmed: true,
    };
    let lobBlasts = 0;
    for (let i = 0; i < 60; i++) {
      const r = stepDiscPhysics(
        [lobbed],
        bounds,
        { gx: 0, gy: DEFAULT_GRAVITY_Y, zeroG: false, tuning: { throwThreshold: 500 } },
        1 / 60,
      );
      lobBlasts += r.blasts.length;
    }
    expect(lobbed.throwArmed).toBe(false);
    expect(lobBlasts).toBe(0);
  });

  it("scales radius cleanly across 251..1,000 discs and keeps 1,000 discs strictly contained with zero NaN", () => {
    const mobileBounds = { width: 390, height: 430 };
    const desktopBounds = { width: 1200, height: 500 };

    const r300 = computeAdaptiveDiscRadius(mobileBounds.width, mobileBounds.height, 300);
    const r1000 = computeAdaptiveDiscRadius(mobileBounds.width, mobileBounds.height, 1000);
    expect(r300).toBeGreaterThanOrEqual(7.0);
    expect(r300).toBeLessThan(9.5);
    expect(r1000).toBeGreaterThanOrEqual(5.5);
    expect(r1000).toBeLessThan(7.0);

    const specs = Array.from({ length: 1000 }, (_, i) => ({
      id: `mass-${i}`,
      releaseId: Math.floor(i / 2) + 1,
      discIdx: i % 2,
      finishBucket: i % 3 === 0 ? "Classic Black" : "Solid Colored",
    }));
    const bodies = spawnBodiesForCrate(specs, desktopBounds, { seedOffset: 777 });

    const start = performance.now();
    let elapsedMs = 0;
    let totalBlasts = 0;
    for (let i = 0; i < 90; i++) {
      elapsedMs += 1000 / 60;
      const res = stepDiscPhysics(
        bodies,
        desktopBounds,
        { gx: 0, gy: DEFAULT_GRAVITY_Y, zeroG: false, elapsedMs },
        1 / 60,
      );
      totalBlasts += res.blasts.length;
    }
    const elapsedRuntimeMs = performance.now() - start;
    console.info(`[discPhysics] 1,000 discs x 90 steps completed in ${elapsedRuntimeMs.toFixed(1)} ms`);

    expect(totalBlasts).toBe(0);
    for (const b of bodies) {
      expect(b.spawned).toBe(true);
      expect(Number.isFinite(b.x)).toBe(true);
      expect(Number.isFinite(b.y)).toBe(true);
      expect(Number.isFinite(b.vx)).toBe(true);
      expect(Number.isFinite(b.vy)).toBe(true);
      expect(Number.isFinite(b.omega)).toBe(true);
      expect(b.x).toBeGreaterThanOrEqual(b.r - 0.01);
      expect(b.x).toBeLessThanOrEqual(desktopBounds.width - b.r + 0.01);
      expect(b.y).toBeGreaterThanOrEqual(b.r - 0.01);
      expect(b.y).toBeLessThanOrEqual(desktopBounds.height - b.r + 0.01);
    }
  });
});
