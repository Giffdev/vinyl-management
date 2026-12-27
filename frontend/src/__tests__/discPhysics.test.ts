import { describe, expect, it } from "vitest";
import {
  applyCrateShake,
  clampVelocity,
  computeAdaptiveDiscRadius,
  computeKineticEnergy,
  DEFAULT_GRAVITY_Y,
  DEFAULT_MAX_SPEED,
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

  it("ramps spin upward while held and preserves charged spin on release", () => {
    const bounds = { width: 600, height: 420 };
    const bodies: DiscBody[] = [
      {
        id: "charge-1",
        releaseId: 1,
        discIdx: 0,
        x: 300,
        y: 200,
        vx: 0,
        vy: 0,
        r: 28,
        angle: 0,
        omega: 0,
        mass: 1,
        invMass: 1,
        finishBucket: "Splatter",
        grabbed: true,
        spawnDelayMs: 0,
        spawned: true,
      },
    ];

    const dt = 1 / 60;
    let holdSec = 0;
    for (let i = 0; i < 30; i++) {
      holdSec += dt;
      stepDiscPhysics(
        bodies,
        bounds,
        {
          gx: 0,
          gy: DEFAULT_GRAVITY_Y,
          zeroG: false,
          grabTarget: { id: "charge-1", x: 300, y: 200, holdSec },
        },
        dt,
      );
    }
    const omegaAtHalfSec = Math.abs(bodies[0].omega);
    expect(omegaAtHalfSec).toBeGreaterThan(1.5);

    for (let i = 0; i < 90; i++) {
      holdSec += dt;
      stepDiscPhysics(
        bodies,
        bounds,
        {
          gx: 0,
          gy: DEFAULT_GRAVITY_Y,
          zeroG: false,
          grabTarget: { id: "charge-1", x: 300, y: 200, holdSec },
        },
        dt,
      );
    }
    const omegaAtTwoSec = Math.abs(bodies[0].omega);
    expect(omegaAtTwoSec).toBeGreaterThan(omegaAtHalfSec);
    expect(omegaAtTwoSec).toBeGreaterThan(10);

    // Releasing must preserve high spin instead of clamping down to 6.5 rad/s
    stepDiscPhysics(
      bodies,
      bounds,
      { gx: 0, gy: DEFAULT_GRAVITY_Y, zeroG: false, grabTarget: null },
      dt,
    );
    expect(Math.abs(bodies[0].omega)).toBeGreaterThan(10);
  });

  it("keeps 223 discs strictly in bounds with zero NaN using the spatial hash grid", () => {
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
    for (let i = 0; i < 120; i++) {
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
      expect(Number.isFinite(b.omega)).toBe(true);
      expect(b.x).toBeGreaterThanOrEqual(b.r - 0.01);
      expect(b.x).toBeLessThanOrEqual(bounds.width - b.r + 0.01);
      expect(b.y).toBeGreaterThanOrEqual(b.r - 0.01);
      expect(b.y).toBeLessThanOrEqual(bounds.height - b.r + 0.01);
    }

    // Confirm substantial pairwise separation (very few severe overlaps)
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

  it("blasts resting neighbor, emits shockwave, and burns spin on charged disc-to-disc hit", () => {
    const bounds = { width: 700, height: 460 };
    const bodies: DiscBody[] = [
      {
        id: "bey-1",
        releaseId: 1,
        discIdx: 0,
        x: 300,
        y: 220,
        vx: 0,
        vy: 0,
        r: 26,
        angle: 0,
        omega: 22,
        mass: 1,
        invMass: 1,
        finishBucket: "Splatter",
        grabbed: false,
        spawnDelayMs: 0,
        spawned: true,
        blastCooldownMs: 0,
      },
      {
        id: "neighbor-1",
        releaseId: 2,
        discIdx: 0,
        x: 350,
        y: 220,
        vx: 0,
        vy: 0,
        r: 26,
        angle: 0,
        omega: 0,
        mass: 1,
        invMass: 1,
        finishBucket: "Solid Colored",
        grabbed: false,
        spawnDelayMs: 0,
        spawned: true,
        blastCooldownMs: 0,
      },
    ];

    const res = stepDiscPhysics(
      bodies,
      bounds,
      { gx: 0, gy: DEFAULT_GRAVITY_Y, zeroG: false },
      1 / 60,
    );

    const neighborSpeed = Math.hypot(bodies[1].vx, bodies[1].vy);
    expect(neighborSpeed).toBeGreaterThan(300);
    expect(res.blasts.length).toBeGreaterThanOrEqual(1);
    expect(Math.abs(bodies[0].omega)).toBeLessThan(22);
    expect(bodies[0].blastCooldownMs).toBeGreaterThan(0);

    // Ensure no NaN or tunneling over subsequent steps
    for (let i = 0; i < 60; i++) {
      stepDiscPhysics(
        bodies,
        bounds,
        { gx: 0, gy: DEFAULT_GRAVITY_Y, zeroG: false },
        1 / 60,
      );
    }
    for (const b of bodies) {
      expect(Number.isFinite(b.x)).toBe(true);
      expect(Number.isFinite(b.y)).toBe(true);
      expect(Number.isFinite(b.vx)).toBe(true);
      expect(Number.isFinite(b.vy)).toBe(true);
      expect(Number.isFinite(b.omega)).toBe(true);
      expect(b.x).toBeGreaterThanOrEqual(b.r - 0.01);
      expect(b.x).toBeLessThanOrEqual(bounds.width - b.r + 0.01);
      expect(b.y).toBeGreaterThanOrEqual(b.r - 0.01);
      expect(b.y).toBeLessThanOrEqual(bounds.height - b.r + 0.01);
    }
  });

  it("launches a charged disc sideways when hitting the floor", () => {
    const bounds = { width: 700, height: 420 };
    const r = 24;
    const bodies: DiscBody[] = [
      {
        id: "floor-bey",
        releaseId: 1,
        discIdx: 0,
        x: 350,
        y: bounds.height - r + 1,
        vx: 0,
        vy: 140,
        r,
        angle: 0,
        omega: 20,
        mass: 1,
        invMass: 1,
        finishBucket: "Liquid-Filled",
        grabbed: false,
        spawnDelayMs: 0,
        spawned: true,
        blastCooldownMs: 0,
      },
    ];

    const res = stepDiscPhysics(
      bodies,
      bounds,
      { gx: 0, gy: DEFAULT_GRAVITY_Y, zeroG: false },
      1 / 60,
    );

    expect(Math.abs(bodies[0].vx)).toBeGreaterThan(250);
    expect(bodies[0].vx).toBeGreaterThan(250);
    expect(bodies[0].vy).toBeLessThan(0);
    expect(res.blasts.length).toBeGreaterThanOrEqual(1);
    expect(Math.abs(bodies[0].omega)).toBeLessThan(20);
    expect(Number.isFinite(bodies[0].x)).toBe(true);
    expect(bodies[0].x).toBeGreaterThanOrEqual(r - 0.01);
    expect(bodies[0].x).toBeLessThanOrEqual(bounds.width - r + 0.01);
    expect(bodies[0].y).toBeLessThanOrEqual(bounds.height - r + 0.01);
  });

  it("preserves mid-air charged spin and prevents resting brake while charged", () => {
    const bounds = { width: 600, height: 460 };
    const bodies: DiscBody[] = [
      {
        id: "midair",
        releaseId: 1,
        discIdx: 0,
        x: 300,
        y: 80,
        vx: 0,
        vy: 0,
        r: 22,
        angle: 0,
        omega: 18,
        mass: 1,
        invMass: 1,
        finishBucket: "Splatter",
        grabbed: false,
        spawnDelayMs: 0,
        spawned: true,
        blastCooldownMs: 0,
      },
    ];

    // 30 frames (0.5s) in mid-air before hitting the floor: 18 * 0.992^30 ~= 14.1
    for (let i = 0; i < 30; i++) {
      stepDiscPhysics(
        bodies,
        bounds,
        { gx: 0, gy: 400, zeroG: false },
        1 / 60,
      );
    }
    expect(Math.abs(bodies[0].omega)).toBeGreaterThan(13);
  });

  it("transfers direct tangential spin-friction force from a held spinning disc scaling with spinFriction", () => {
    const runWithFriction = (spinFriction: number) => {
      const bounds = { width: 640, height: 420 };
      const bodies: DiscBody[] = [
        {
          id: "held-spinner",
          releaseId: 1,
          discIdx: 0,
          x: 300,
          y: 200,
          vx: 0,
          vy: 0,
          r: 28,
          angle: 0,
          omega: 20,
          mass: 1,
          invMass: 1,
          finishBucket: "Splatter",
          grabbed: true,
          spawnDelayMs: 0,
          spawned: true,
        },
        {
          id: "touching-resting",
          releaseId: 2,
          discIdx: 0,
          x: 355,
          y: 200,
          vx: 0,
          vy: 0,
          r: 28,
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

      stepDiscPhysics(
        bodies,
        bounds,
        {
          gx: 0,
          gy: 0,
          zeroG: true,
          grabTarget: { id: "held-spinner", x: 300, y: 200, holdSec: 2.0 },
          tuning: { spinFriction },
        },
        1 / 60,
      );
      return bodies[1];
    };

    const low = runWithFriction(0.5);
    const high = runWithFriction(2.4);

    // Held disc spins clockwise (omega > 0) touching left of resting disc -> pushes resting disc along +t (+y)
    expect(Math.hypot(low.vx, low.vy)).toBeGreaterThan(80);
    expect(Math.hypot(high.vx, high.vy)).toBeGreaterThan(Math.hypot(low.vx, low.vy) * 2);
    expect(high.vy).toBeGreaterThan(low.vy);
  });

  it("detonates an armed disc on disc or floor impact, disarms it, and scales with explosionPower", () => {
    const runExplosion = (explosionPower: number, hitFloor: boolean) => {
      const bounds = { width: 720, height: 460 };
      const r = 24;
      const bodies: DiscBody[] = [
        {
          id: "bomb",
          releaseId: 1,
          discIdx: 0,
          x: 360,
          y: hitFloor ? bounds.height - r + 1 : 220,
          vx: 0,
          vy: 200,
          r,
          angle: 0,
          omega: 26,
          mass: 1,
          invMass: 1,
          finishBucket: "Splatter",
          grabbed: false,
          spawnDelayMs: 0,
          spawned: true,
          armedExplosion: true,
          chargeLevel: 1,
        },
        {
          id: "bystander-1",
          releaseId: 2,
          discIdx: 0,
          x: hitFloor ? 430 : 407,
          y: hitFloor ? bounds.height - r : 220,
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
        },
        {
          id: "bystander-2",
          releaseId: 3,
          discIdx: 0,
          x: 260,
          y: hitFloor ? bounds.height - r : 210,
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
        },
      ];

      const res = stepDiscPhysics(
        bodies,
        bounds,
        {
          gx: 0,
          gy: DEFAULT_GRAVITY_Y,
          zeroG: false,
          tuning: { explosionPower },
        },
        1 / 60,
      );
      return { res, bomb: bodies[0], far: bodies[2] };
    };

    const soft = runExplosion(0.5, false);
    const huge = runExplosion(2.5, false);
    const floorHit = runExplosion(1.5, true);

    expect(soft.res.blasts.some((b) => b.kind === "explosion")).toBe(true);
    expect(soft.bomb.armedExplosion).toBe(false);
    expect(soft.bomb.chargeLevel).toBe(0);

    expect(huge.res.blasts.some((b) => b.kind === "explosion")).toBe(true);
    expect(huge.bomb.armedExplosion).toBe(false);
    const softSpeed = Math.hypot(soft.far.vx, soft.far.vy);
    const hugeSpeed = Math.hypot(huge.far.vx, huge.far.vy);
    expect(hugeSpeed).toBeGreaterThan(softSpeed * 1.4);

    expect(floorHit.res.blasts.some((b) => b.kind === "explosion")).toBe(true);
    expect(floorHit.bomb.armedExplosion).toBe(false);
    expect(floorHit.bomb.vy).toBeLessThan(-400);
  });

  it("scales charge speed and arms explosion at high charge", () => {
    const runCharge = (chargeSpeed: number) => {
      const bounds = { width: 600, height: 420 };
      const body: DiscBody = {
        id: "c",
        releaseId: 1,
        discIdx: 0,
        x: 300,
        y: 200,
        vx: 0,
        vy: 0,
        r: 26,
        angle: 0,
        omega: 0,
        mass: 1,
        invMass: 1,
        finishBucket: "Splatter",
        grabbed: true,
        spawnDelayMs: 0,
        spawned: true,
      };
      stepDiscPhysics(
        [body],
        bounds,
        {
          gx: 0,
          gy: 0,
          zeroG: true,
          grabTarget: { id: "c", x: 300, y: 200, holdSec: 1.0 },
          tuning: { chargeSpeed },
        },
        1 / 60,
      );
      return body;
    };

    const slow = runCharge(0.6);
    const fast = runCharge(2.8);
    expect(fast.chargeLevel ?? 0).toBeGreaterThan(slow.chargeLevel ?? 0);
    expect(fast.armedExplosion).toBe(true);
    expect(slow.armedExplosion).toBe(false);
  });
});
