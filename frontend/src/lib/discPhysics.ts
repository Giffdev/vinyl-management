export interface CrateTuningParams {
  spinFriction: number;   // 0.2..3.5, default 2.0
  explosionPower: number; // 0.3..4.0, default 3.0
  chargeSpeed: number;    // 0.5..3.0, default 1.0
  bounciness: number;     // 0.15..0.85, default 0.70
}

export const DEFAULT_CRATE_TUNING: CrateTuningParams = {
  spinFriction: 2.0,
  explosionPower: 3.0,
  chargeSpeed: 1.0,
  bounciness: 0.7,
};

export interface DiscBody {
  id: string;
  releaseId: number;
  discIdx: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  angle: number;
  omega: number;
  mass: number;
  invMass: number;
  finishBucket: string;
  grabbed: boolean;
  spawnDelayMs: number;
  spawned: boolean;
  blastCooldownMs?: number;
  chargeLevel?: number;
  armedExplosion?: boolean;
}

export interface CrateBounds {
  width: number;
  height: number;
}

export interface GrabTarget {
  id: string;
  x: number;
  y: number;
  holdSec?: number;
}

export interface CratePhysicsConfig {
  gx: number;
  gy: number;
  zeroG: boolean;
  restitution?: number;
  friction?: number;
  linearDamping?: number;
  angularDamping?: number;
  maxSpeed?: number;
  grabTarget?: GrabTarget | null;
  elapsedMs?: number;
  tuning?: Partial<CrateTuningParams>;
}

export interface BlastEvent {
  x: number;
  y: number;
  radius: number;
  intensity: number;
  kind: "blast" | "explosion";
}

export interface PhysicsStepResult {
  activeCount: number;
  allSpawned: boolean;
  kineticEnergy: number;
  maxSpeedObserved: number;
  sleeping: boolean;
  blasts: BlastEvent[];
}

export interface DiscSpawnSpec {
  id: string;
  releaseId: number;
  discIdx: number;
  finishBucket: string;
}

export interface SpawnOptions {
  reducedMotion?: boolean;
  seedOffset?: number;
  gx?: number;
  gy?: number;
}

export const DEFAULT_GRAVITY_Y = 980;
export const DEFAULT_RESTITUTION = 0.36;
export const DEFAULT_FRICTION = 0.22;
export const DEFAULT_MAX_SPEED = 1400;
export const MAX_NORMAL_OMEGA = 6.5;
export const MAX_OMEGA = 28;
const SPATIAL_GRID_THRESHOLD = 36;
const SOLVER_ITERATIONS = 6;
const MAX_STEP_DT = 1 / 30;
const SLEEP_SPEED_THRESHOLD = 14;
const SLEEP_OMEGA_THRESHOLD = 0.3;

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeRng(seed: number): () => number {
  let state = seed === 0 ? 0x9e3779b9 : seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

export function clampVelocity(
  vx: number,
  vy: number,
  maxSpeed = DEFAULT_MAX_SPEED,
): { vx: number; vy: number } {
  const safeVx = Number.isFinite(vx) ? vx : 0;
  const safeVy = Number.isFinite(vy) ? vy : 0;
  const speed = Math.hypot(safeVx, safeVy);
  if (speed <= maxSpeed || speed === 0) {
    return { vx: safeVx, vy: safeVy };
  }
  const scale = maxSpeed / speed;
  return { vx: safeVx * scale, vy: safeVy * scale };
}

export function computeAdaptiveDiscRadius(
  width: number,
  height: number,
  count: number,
): number {
  const safeW = Math.max(120, Number.isFinite(width) ? width : 360);
  const safeH = Math.max(160, Number.isFinite(height) ? height : 380);
  const safeCount = Math.max(1, count);
  // Target ~45-58% piled height assuming ~0.74 random 2D circle packing density.
  const targetDiscArea = safeW * safeH * 0.4;
  const rawR = Math.sqrt(targetDiscArea / (safeCount * Math.PI));
  const maxR = Math.min(44, Math.max(22, Math.min(safeW, safeH) * 0.115));
  const minFloor = safeCount > 130 ? 9.5 : 13;
  const minR = Math.min(minFloor, safeW * 0.042);
  return Math.round(Math.max(minR, Math.min(maxR, rawR)) * 10) / 10;
}

export function spawnBodiesForCrate(
  specs: DiscSpawnSpec[],
  bounds: CrateBounds,
  options: SpawnOptions = {},
): DiscBody[] {
  const count = specs.length;
  if (count === 0) return [];

  const r = computeAdaptiveDiscRadius(bounds.width, bounds.height, count);
  const mass = Math.max(0.25, (r * r) / 900);
  const invMass = 1 / mass;
  const reducedMotion = Boolean(options.reducedMotion);
  const seedBase = options.seedOffset ?? 0;

  const usableW = Math.max(r * 2 + 8, bounds.width);
  const minX = r + 6;
  const maxX = Math.max(minX, usableW - r - 6);
  const minY = r + 4;
  const maxY = Math.max(minY, Math.min(bounds.height * 0.22, r * 2.2));

  const indices = Array.from({ length: count }, (_, idx) => idx);
  const shuffleRng = makeRng(hashString(`shuffle:${count}:${seedBase}`));
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(shuffleRng() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  const bodies: DiscBody[] = specs.map((spec, idx) => {
    const rng = makeRng(hashString(`${spec.id}:${seedBase}:${idx}`));
    const laneFrac = count === 1 ? 0.5 : (indices[idx] + 0.5) / count;
    const jitter = (rng() - 0.5) * Math.min(r * 1.4, (maxX - minX) * 0.18);
    const x = Math.max(minX, Math.min(maxX, minX + laneFrac * (maxX - minX) + jitter));
    const y = reducedMotion
      ? Math.max(
          minY,
          Math.min(bounds.height - r - 6, bounds.height * 0.35 + rng() * bounds.height * 0.48),
        )
      : minY + rng() * (maxY - minY);
    const spawnDelayMs = reducedMotion ? 0 : Math.round((indices[idx] / Math.max(1, count - 1)) * 380);

    return {
      id: spec.id,
      releaseId: spec.releaseId,
      discIdx: spec.discIdx,
      x,
      y,
      vx: reducedMotion ? (rng() - 0.5) * 40 : (rng() - 0.5) * 90,
      vy: reducedMotion ? 0 : 190 + rng() * 140,
      r,
      angle: rng() * Math.PI * 2,
      omega: reducedMotion ? 0 : (rng() - 0.5) * 2.4,
      mass,
      invMass,
      finishBucket: spec.finishBucket,
      grabbed: false,
      spawnDelayMs,
      spawned: reducedMotion,
      blastCooldownMs: 0,
    };
  });

  if (reducedMotion) {
    const settleConfig: CratePhysicsConfig = {
      gx: options.gx ?? 0,
      gy: options.gy ?? DEFAULT_GRAVITY_Y,
      zeroG: false,
      elapsedMs: 1000,
    };
    for (let i = 0; i < 120; i++) {
      stepDiscPhysics(bodies, bounds, settleConfig, 1 / 60);
    }
    for (const body of bodies) {
      body.vx = 0;
      body.vy = 0;
      body.omega = 0;
    }
  }

  return bodies;
}

export function stepDiscPhysics(
  bodies: DiscBody[],
  bounds: CrateBounds,
  config: CratePhysicsConfig,
  rawDt: number,
): PhysicsStepResult {
  const dt = Math.max(0, Math.min(MAX_STEP_DT, Number.isFinite(rawDt) ? rawDt : 0));
  const width = Math.max(60, bounds.width);
  const height = Math.max(60, bounds.height);
  const tuning: CrateTuningParams = {
    spinFriction: config.tuning?.spinFriction ?? DEFAULT_CRATE_TUNING.spinFriction,
    explosionPower: config.tuning?.explosionPower ?? DEFAULT_CRATE_TUNING.explosionPower,
    chargeSpeed: config.tuning?.chargeSpeed ?? DEFAULT_CRATE_TUNING.chargeSpeed,
    bounciness: config.tuning?.bounciness ?? DEFAULT_CRATE_TUNING.bounciness,
  };
  const restitution =
    config.restitution ??
    (config.tuning?.bounciness !== undefined ? config.tuning.bounciness : DEFAULT_RESTITUTION);
  const friction = config.friction ?? DEFAULT_FRICTION;
  const maxSpeed = config.maxSpeed ?? DEFAULT_MAX_SPEED;
  const linearDamping = config.linearDamping ?? (config.zeroG ? 0.996 : 0.995);
  const angularDamping = config.angularDamping ?? (config.zeroG ? 0.985 : 0.945);
  const elapsedMs = config.elapsedMs ?? Number.POSITIVE_INFINITY;
  const grabTarget = config.grabTarget ?? null;

  const dampScale = dt > 0 ? dt * 60 : 0;
  const linFactor = dampScale > 0 ? Math.pow(linearDamping, dampScale) : 1;
  const angFactor = dampScale > 0 ? Math.pow(angularDamping, dampScale) : 1;

  let allSpawned = true;
  let activeCount = 0;
  const active: DiscBody[] = [];
  const prevX: number[] = [];
  const prevY: number[] = [];
  const blasts: BlastEvent[] = [];

  for (const b of bodies) {
    if (!b.spawned) {
      if (elapsedMs >= b.spawnDelayMs) {
        b.spawned = true;
      } else {
        allSpawned = false;
        continue;
      }
    }
    b.grabbed = Boolean(grabTarget && grabTarget.id === b.id);
    if ((b.blastCooldownMs ?? 0) > 0) {
      b.blastCooldownMs = Math.max(0, (b.blastCooldownMs ?? 0) - dt * 1000);
    }
    active.push(b);
    activeCount += 1;

    if (dt === 0) continue;

    if (b.grabbed && grabTarget) {
      const stiffness = 240;
      const damping = 22;
      const ax = (grabTarget.x - b.x) * stiffness - b.vx * damping;
      const ay = (grabTarget.y - b.y) * stiffness - b.vy * damping;
      b.vx += ax * dt;
      b.vy += ay * dt;

      const holdSec = Math.max(0, grabTarget.holdSec ?? 0);
      const chargeTimeSec = 2.4 / Math.max(0.4, tuning.chargeSpeed);
      if (holdSec < 0.1) {
        b.chargeLevel = 0;
        b.armedExplosion = false;
        b.omega *= Math.pow(0.92, dampScale);
      } else {
        const charge = Math.min(1, (holdSec - 0.1) / chargeTimeSec);
        b.chargeLevel = charge;
        b.armedExplosion = charge >= 0.88;
        const targetSpeed = 2.6 + charge * 25.4;
        const dir = b.omega < -1 ? -1 : 1;
        const targetOmega = dir * targetSpeed;
        const blend = 1 - Math.exp(-8 * dt);
        b.omega += (targetOmega - b.omega) * blend;
      }
    } else {
      if (!config.zeroG) {
        b.vx += config.gx * dt;
        b.vy += config.gy * dt;
      }
      b.vx *= linFactor;
      b.vy *= linFactor;
      // Preserve mid-air spin on charged/armed discs so they rip into the pile
      const isCharged = Math.abs(b.omega) > MAX_NORMAL_OMEGA || Boolean(b.armedExplosion);
      b.omega *= isCharged ? Math.pow(0.992, dampScale) : angFactor;
    }

    const clamped = clampVelocity(b.vx, b.vy, maxSpeed);
    b.vx = clamped.vx;
    b.vy = clamped.vy;
    b.omega = Math.max(-MAX_OMEGA, Math.min(MAX_OMEGA, Number.isFinite(b.omega) ? b.omega : 0));

    prevX.push(b.x);
    prevY.push(b.y);
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.angle += b.omega * dt;
  }

  const triggerRadialBlast = (
    bx: number,
    by: number,
    blastR: number,
    blastStr: number,
    charge: number,
    exclude?: DiscBody,
  ) => {
    const pwrScale = 0.7 + 0.3 * tuning.explosionPower;
    const effR = blastR * pwrScale;
    const effStr = blastStr * pwrScale;
    for (const other of active) {
      if (other === exclude || other.grabbed) continue;
      const rdx = other.x - bx;
      const rdy = other.y - by;
      const dist = Math.hypot(rdx, rdy);
      if (dist >= effR) continue;
      const falloff = 1 - dist / effR;
      const rnx = dist > 0.001 ? rdx / dist : 0;
      const rny = dist > 0.001 ? rdy / dist : -1;
      const push = falloff * effStr;
      other.vx += rnx * push;
      other.vy += rny * push - falloff * (180 + charge * 320) * pwrScale;
      const limit = Math.min(MAX_OMEGA, Math.max(MAX_NORMAL_OMEGA, Math.abs(other.omega)));
      other.omega = Math.max(
        -limit,
        Math.min(limit, other.omega + (rnx >= 0 ? 1 : -1) * falloff * 3.5),
      );
      const oc = clampVelocity(other.vx, other.vy, maxSpeed);
      other.vx = oc.vx;
      other.vy = oc.vy;
    }
    blasts.push({ x: bx, y: by, radius: effR, intensity: charge, kind: "blast" });
  };

  const triggerFullExplosion = (detonator: DiscBody, impactX: number, impactY: number) => {
    detonator.armedExplosion = false;
    detonator.chargeLevel = 0;
    detonator.blastCooldownMs = 260;
    const pwr = tuning.explosionPower;
    const blastR = Math.max(
      150,
      Math.min(Math.max(width, height) * 0.72, detonator.r * (9.5 + 5.5 * pwr)),
    );
    const blastStr = 720 + 580 * pwr;

    let spinIdx = 1;
    for (const other of active) {
      if (other === detonator || other.grabbed) continue;
      const rdx = other.x - impactX;
      const rdy = other.y - impactY;
      const dist = Math.hypot(rdx, rdy);
      if (dist >= blastR) continue;
      const falloff = 1 - dist / blastR;
      const rnx = dist > 0.001 ? rdx / dist : Math.cos(spinIdx * 2.399);
      const rny = dist > 0.001 ? rdy / dist : -1;
      const push = falloff * blastStr;
      other.vx += rnx * push;
      other.vy += rny * push - falloff * (340 + 380 * pwr);
      const randSign =
        Math.sin(other.releaseId * 12.9898 + impactX * 0.13 + spinIdx * 78.233) >= 0 ? 1 : -1;
      const spinKick = randSign * falloff * (2.5 + 3.5 * Math.min(2, pwr));
      other.omega = Math.max(
        -MAX_NORMAL_OMEGA,
        Math.min(MAX_NORMAL_OMEGA, other.omega + spinKick),
      );
      const oc = clampVelocity(other.vx, other.vy, maxSpeed);
      other.vx = oc.vx;
      other.vy = oc.vy;
      spinIdx += 1;
    }

    const ricDir = impactX > width * 0.5 ? -1 : 1;
    const spinSign = Math.sign(detonator.omega) || ricDir;
    detonator.vx += spinSign * (280 + 220 * pwr) + ricDir * 140;
    detonator.vy = Math.min(detonator.vy, -(460 + 260 * pwr));
    detonator.omega *= 0.58;
    const dc = clampVelocity(detonator.vx, detonator.vy, maxSpeed);
    detonator.vx = dc.vx;
    detonator.vy = dc.vy;

    blasts.push({
      x: impactX,
      y: impactY,
      radius: blastR,
      intensity: Math.min(2.5, 1.0 + pwr * 0.5),
      kind: "explosion",
    });
  };

  const resolvePair = (i: number, j: number, iter: number) => {
    const a = active[i];
    const b = active[j];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const minDist = a.r + b.r;
    const distSq = dx * dx + dy * dy;
    if (distSq >= minDist * minDist) return;

    let dist = Math.sqrt(distSq);
    let nx = 1;
    let ny = 0;
    if (dist > 0.0001) {
      nx = dx / dist;
      ny = dy / dist;
    } else {
      // Deterministic tie-breaker when centers coincide
      const angle = ((i * 73 + j * 37) % 360) * (Math.PI / 180);
      nx = Math.cos(angle);
      ny = Math.sin(angle);
      dist = 0;
    }

    const overlap = minDist - dist;
    const invSum = a.invMass + b.invMass;
    const sepScale = (overlap * 0.88) / invSum;
    if (!a.grabbed) {
      a.x -= nx * sepScale * a.invMass;
      a.y -= ny * sepScale * a.invMass;
    }
    if (!b.grabbed) {
      b.x += nx * sepScale * b.invMass;
      b.y += ny * sepScale * b.invMass;
    }

    const rvx = b.vx - a.vx;
    const rvy = b.vy - a.vy;
    const velAlongNormal = rvx * nx + rvy * ny;
    if (velAlongNormal < 0) {
      const e = Math.abs(velAlongNormal) < 35 ? 0 : restitution;
      const jImp = (-(1 + e) * velAlongNormal) / invSum;
      const ix = jImp * nx;
      const iy = jImp * ny;
      if (!a.grabbed) {
        a.vx -= ix * a.invMass;
        a.vy -= iy * a.invMass;
      }
      if (!b.grabbed) {
        b.vx += ix * b.invMass;
        b.vy += iy * b.invMass;
      }

      // Tangential friction + spin transfer (solid disc: I = 0.5 * m * r^2)
      const tx = -ny;
      const ty = nx;
      const relTan = (b.vx - a.vx) * tx + (b.vy - a.vy) * ty - (a.omega * a.r + b.omega * b.r);
      const kTan = 3 * invSum;
      const jtRaw = -relTan / kTan;
      const jtMax = jImp * friction;
      const jt = Math.max(-jtMax, Math.min(jtMax, jtRaw));
      const fx = jt * tx;
      const fy = jt * ty;
      if (!a.grabbed) {
        a.vx -= fx * a.invMass;
        a.vy -= fy * a.invMass;
      }
      if (!b.grabbed) {
        b.vx += fx * b.invMass;
        b.vy += fy * b.invMass;
      }
      // Skip angular torque during tiny single-frame resting gravity pressure
      if (Math.abs(velAlongNormal) > 18 || Math.abs(relTan) > 20) {
        if (!a.grabbed) {
          const limit = Math.min(MAX_OMEGA, Math.max(MAX_NORMAL_OMEGA, Math.abs(a.omega)));
          const next = a.omega - ((2 * jt * a.invMass) / Math.max(8, a.r)) * 0.65;
          a.omega = Math.max(-limit, Math.min(limit, next));
        }
        if (!b.grabbed) {
          const limit = Math.min(MAX_OMEGA, Math.max(MAX_NORMAL_OMEGA, Math.abs(b.omega)));
          const next = b.omega - ((2 * jt * b.invMass) / Math.max(8, b.r)) * 0.65;
          b.omega = Math.max(-limit, Math.min(limit, next));
        }
      }
    }

    // Direct spin-friction contact forces + full-charge explosion (once per pair per step)
    if (iter === 0) {
      const impactX = (a.x + b.x) * 0.5;
      const impactY = (a.y + b.y) * 0.5;
      let justExploded = false;

      if (!a.grabbed && a.armedExplosion) {
        triggerFullExplosion(a, impactX, impactY);
        justExploded = true;
      }
      if (!b.grabbed && b.armedExplosion) {
        triggerFullExplosion(b, impactX, impactY);
        justExploded = true;
      }

      // Direct contact spin-friction forces (both held grinding & free spinning),
      // regardless of velAlongNormal
      const tx = -ny;
      const ty = nx;
      if (Math.abs(a.omega) > 1.8 && !b.grabbed) {
        const surfaceSpeed = Math.abs(a.omega) * a.r;
        const spinSign = Math.sign(a.omega);
        const kick = Math.min(900, surfaceSpeed * 0.48 * tuning.spinFriction);
        b.vx += spinSign * tx * kick + nx * kick * 0.28;
        b.vy += spinSign * ty * kick + ny * kick * 0.28 - Math.min(160, kick * 0.22);
        const bc = clampVelocity(b.vx, b.vy, maxSpeed);
        b.vx = bc.vx;
        b.vy = bc.vy;
        if (Math.abs(b.omega) <= MAX_NORMAL_OMEGA) {
          b.omega = Math.max(
            -MAX_NORMAL_OMEGA,
            Math.min(
              MAX_NORMAL_OMEGA,
              b.omega - spinSign * Math.min(3.5, (kick / Math.max(12, b.r)) * 0.12),
            ),
          );
        }
        if (!a.grabbed) {
          a.vx -= spinSign * tx * kick * 0.32;
          a.vy -= spinSign * ty * kick * 0.32;
          a.omega *= 0.92;
          const ac = clampVelocity(a.vx, a.vy, maxSpeed);
          a.vx = ac.vx;
          a.vy = ac.vy;
        }
      }
      if (Math.abs(b.omega) > 1.8 && !a.grabbed) {
        const surfaceSpeed = Math.abs(b.omega) * b.r;
        const spinSign = Math.sign(b.omega);
        const kick = Math.min(900, surfaceSpeed * 0.48 * tuning.spinFriction);
        // B's surface at -r_b * n moves opposite t
        a.vx += -spinSign * tx * kick - nx * kick * 0.28;
        a.vy += -spinSign * ty * kick - ny * kick * 0.28 - Math.min(160, kick * 0.22);
        const ac = clampVelocity(a.vx, a.vy, maxSpeed);
        a.vx = ac.vx;
        a.vy = ac.vy;
        if (Math.abs(a.omega) <= MAX_NORMAL_OMEGA) {
          a.omega = Math.max(
            -MAX_NORMAL_OMEGA,
            Math.min(
              MAX_NORMAL_OMEGA,
              a.omega - spinSign * Math.min(3.5, (kick / Math.max(12, a.r)) * 0.12),
            ),
          );
        }
        if (!b.grabbed) {
          b.vx -= -spinSign * tx * kick * 0.32;
          b.vy -= -spinSign * ty * kick * 0.32;
          b.omega *= 0.92;
          const bc = clampVelocity(b.vx, b.vy, maxSpeed);
          b.vx = bc.vx;
          b.vy = bc.vy;
        }
      }

      if (!justExploded) {
        const aCharged = !a.grabbed && Math.abs(a.omega) > 8.5;
        const bCharged = !b.grabbed && Math.abs(b.omega) > 8.5;
        if (aCharged || bCharged) {
          const spinner = aCharged && (!bCharged || Math.abs(a.omega) >= Math.abs(b.omega)) ? a : b;
          const target = spinner === a ? b : a;
          const charge = Math.max(0, Math.min(1, (Math.abs(spinner.omega) - 7) / 19));
          const snx = spinner === a ? nx : -nx;
          const sny = spinner === a ? ny : -ny;
          const stx = -sny;
          const sty = snx;
          const spinDir = Math.sign(spinner.omega) || 1;
          const boost = 340 + charge * 780;

          if (!target.grabbed) {
            target.vx += snx * boost * 0.72 + stx * spinDir * boost * 0.48;
            target.vy += sny * boost * 0.72 + sty * spinDir * boost * 0.48 - (120 + charge * 260);
            const targetLimit = Math.min(
              MAX_OMEGA,
              Math.max(MAX_NORMAL_OMEGA, Math.abs(target.omega)),
            );
            target.omega = Math.max(
              -targetLimit,
              Math.min(targetLimit, target.omega - spinDir * (1.8 + charge * 3.0)),
            );
            const tc = clampVelocity(target.vx, target.vy, maxSpeed);
            target.vx = tc.vx;
            target.vy = tc.vy;
          }

          const ricochet = 140 + charge * 260;
          spinner.vx += -snx * ricochet * 0.55 - stx * spinDir * ricochet * 0.65;
          spinner.vy += -sny * ricochet * 0.55 - sty * spinDir * ricochet * 0.65 - (95 + charge * 150);
          const sc = clampVelocity(spinner.vx, spinner.vy, maxSpeed);
          spinner.vx = sc.vx;
          spinner.vy = sc.vy;

          let blasted = false;
          if (charge >= 0.25 && (spinner.blastCooldownMs ?? 0) <= 0) {
            blasted = true;
            spinner.blastCooldownMs = 180;
            const blastR = Math.max(95, spinner.r * (5.2 + charge * 4.5));
            const blastStr = 420 + charge * 820;
            triggerRadialBlast(impactX, impactY, blastR, blastStr, charge, spinner);
          }

          spinner.omega *= blasted ? 0.74 : 0.86;
        }
      }
    }
  };

  // Pre-allocate spatial hash grid buffers once per step when disc count is large
  const useGrid = active.length > SPATIAL_GRID_THRESHOLD;
  let cellSize = 44;
  let gridCols = 1;
  let gridRows = 1;
  let gridHead: Int32Array | null = null;
  let gridNext: Int32Array | null = null;
  if (useGrid) {
    let maxR = 10;
    for (let i = 0; i < active.length; i++) {
      if (active[i].r > maxR) maxR = active[i].r;
    }
    cellSize = Math.max(20, maxR * 2.2);
    gridCols = Math.max(1, Math.ceil(width / cellSize) + 2);
    gridRows = Math.max(1, Math.ceil(height / cellSize) + 2);
    gridHead = new Int32Array(gridCols * gridRows);
    gridNext = new Int32Array(active.length);
  }

  for (let iter = 0; iter < SOLVER_ITERATIONS; iter++) {
    // Pairwise circle-circle separation & impulse
    if (useGrid && gridHead && gridNext) {
      gridHead.fill(-1);
      for (let i = 0; i < active.length; i++) {
        const b = active[i];
        const gx = Math.max(0, Math.min(gridCols - 1, Math.floor(b.x / cellSize) + 1));
        const gy = Math.max(0, Math.min(gridRows - 1, Math.floor(b.y / cellSize) + 1));
        const cellIdx = gy * gridCols + gx;
        gridNext[i] = gridHead[cellIdx];
        gridHead[cellIdx] = i;
      }

      for (let gy = 0; gy < gridRows; gy++) {
        const rowBase = gy * gridCols;
        const hasNextRow = gy + 1 < gridRows;
        const nextRowBase = (gy + 1) * gridCols;
        for (let gx = 0; gx < gridCols; gx++) {
          let i = gridHead[rowBase + gx];
          while (i !== -1) {
            // Same cell
            let j = gridNext[i];
            while (j !== -1) {
              resolvePair(i, j, iter);
              j = gridNext[j];
            }
            // Forward neighbor (+1, 0)
            if (gx + 1 < gridCols) {
              j = gridHead[rowBase + gx + 1];
              while (j !== -1) {
                resolvePair(i, j, iter);
                j = gridNext[j];
              }
            }
            if (hasNextRow) {
              // Forward neighbor (-1, +1)
              if (gx > 0) {
                j = gridHead[nextRowBase + gx - 1];
                while (j !== -1) {
                  resolvePair(i, j, iter);
                  j = gridNext[j];
                }
              }
              // Forward neighbor (0, +1)
              j = gridHead[nextRowBase + gx];
              while (j !== -1) {
                resolvePair(i, j, iter);
                j = gridNext[j];
              }
              // Forward neighbor (+1, +1)
              if (gx + 1 < gridCols) {
                j = gridHead[nextRowBase + gx + 1];
                while (j !== -1) {
                  resolvePair(i, j, iter);
                  j = gridNext[j];
                }
              }
            }
            i = gridNext[i];
          }
        }
      }
    } else {
      for (let i = 0; i < active.length; i++) {
        for (let j = i + 1; j < active.length; j++) {
          resolvePair(i, j, iter);
        }
      }
    }

    // Wall collisions (strict containment inside [r, w-r] x [r, h-r])
    for (const b of active) {
      const minX = b.r;
      const maxX = Math.max(b.r, width - b.r);
      const minY = b.r;
      const maxY = Math.max(b.r, height - b.r);
      const wallRestitution = config.zeroG ? Math.max(0.55, restitution) : restitution;

      if (b.x < minX) {
        b.x = minX;
        if (!b.grabbed && b.armedExplosion) {
          if (iter === 0) triggerFullExplosion(b, Math.max(0, b.x - b.r), b.y);
        } else if (b.vx < 0) {
          b.vx = Math.abs(b.vx) < 25 ? 0 : -b.vx * wallRestitution;
          b.vy *= 1 - friction * 0.25;
          if (Math.abs(b.vy) < 18) {
            b.omega *= 0.72;
          } else {
            const limit = Math.min(MAX_OMEGA, Math.max(MAX_NORMAL_OMEGA, Math.abs(b.omega)));
            const next = b.omega * 0.78 + (-b.vy / Math.max(12, b.r)) * 0.22;
            b.omega = Math.max(-limit, Math.min(limit, next));
          }
        }
      } else if (b.x > maxX) {
        b.x = maxX;
        if (!b.grabbed && b.armedExplosion) {
          if (iter === 0) triggerFullExplosion(b, Math.min(width, b.x + b.r), b.y);
        } else if (b.vx > 0) {
          b.vx = Math.abs(b.vx) < 25 ? 0 : -b.vx * wallRestitution;
          b.vy *= 1 - friction * 0.25;
          if (Math.abs(b.vy) < 18) {
            b.omega *= 0.72;
          } else {
            const limit = Math.min(MAX_OMEGA, Math.max(MAX_NORMAL_OMEGA, Math.abs(b.omega)));
            const next = b.omega * 0.78 + (b.vy / Math.max(12, b.r)) * 0.22;
            b.omega = Math.max(-limit, Math.min(limit, next));
          }
        }
      }

      if (b.y < minY) {
        b.y = minY;
        if (!b.grabbed && b.armedExplosion) {
          if (iter === 0) triggerFullExplosion(b, b.x, Math.max(0, b.y - b.r));
        } else if (b.vy < 0) {
          b.vy = Math.abs(b.vy) < 25 ? 0 : -b.vy * wallRestitution;
          b.vx *= 1 - friction * 0.2;
        }
      } else if (b.y > maxY) {
        b.y = maxY;
        if (!b.grabbed && b.armedExplosion) {
          if (iter === 0) triggerFullExplosion(b, b.x, Math.min(height, b.y + b.r));
        } else if (!b.grabbed && Math.abs(b.omega) > 8.5) {
          if (iter === 0) {
            const charge = Math.max(0, Math.min(1, (Math.abs(b.omega) - 7) / 19));
            const spinDir = Math.sign(b.omega) || 1;
            b.vx += spinDir * (420 + charge * 760);
            b.vy = Math.min(b.vy, -(150 + charge * 220));
            const clamped = clampVelocity(b.vx, b.vy, maxSpeed);
            b.vx = clamped.vx;
            b.vy = clamped.vy;
            if (charge >= 0.35 && (b.blastCooldownMs ?? 0) <= 0) {
              b.blastCooldownMs = 180;
              const blastR = Math.max(95, b.r * (5.2 + charge * 4.5));
              const blastStr = 420 + charge * 820;
              triggerRadialBlast(b.x, maxY, blastR, blastStr, charge, b);
            }
            b.omega *= 0.72;
          }
        } else if (b.vy > 0) {
          b.vy = Math.abs(b.vy) < 28 ? 0 : -b.vy * wallRestitution;
          b.vx *= 1 - friction * 0.35;
          if (Math.abs(b.vx) < 18) {
            b.omega *= 0.72;
          } else {
            const limit = Math.min(MAX_OMEGA, Math.max(MAX_NORMAL_OMEGA, Math.abs(b.omega)));
            const next = b.omega * 0.75 + (b.vx / Math.max(10, b.r)) * 0.25;
            b.omega = Math.max(-limit, Math.min(limit, next));
          }
        }
      }

      if (!Number.isFinite(b.x) || !Number.isFinite(b.y)) {
        b.x = (minX + maxX) * 0.5;
        b.y = (minY + maxY) * 0.5;
        b.vx = 0;
        b.vy = 0;
        b.omega = 0;
      }
    }
  }

  let kineticEnergy = 0;
  let maxSpeedObserved = 0;
  let anyAwake = false;

  for (let ai = 0; ai < active.length; ai++) {
    const b = active[ai];
    // Reconcile stored velocity with constrained displacement so wedged stacks settle cleanly
    // Skip while charged/armed so wedged high-spin discs still blast and tear out of the pile
    const isCharged = Math.abs(b.omega) > MAX_NORMAL_OMEGA || Boolean(b.armedExplosion);
    if (!config.zeroG && !b.grabbed && !isCharged && dt > 0 && ai < prevX.length) {
      const actualVx = (b.x - prevX[ai]) / dt;
      const actualVy = (b.y - prevY[ai]) / dt;
      const actualSpeed = Math.hypot(actualVx, actualVy);
      const storedSpeed = Math.hypot(b.vx, b.vy);
      if (actualSpeed < 22 && actualSpeed < storedSpeed) {
        b.vx = b.vx * 0.5 + actualVx * 0.5;
        b.vy = b.vy * 0.5 + actualVy * 0.5;
      }
      if (actualSpeed < 8) {
        b.vx *= 0.55;
        b.vy *= 0.55;
        b.omega *= 0.72;
      }
    }
    const speed = Math.hypot(b.vx, b.vy);
    if (!config.zeroG && !b.grabbed && speed < 10 && Math.abs(b.omega) < 0.25) {
      b.omega *= 0.75;
      if (Math.abs(b.omega) < 0.02) b.omega = 0;
    }
    b.omega = Math.max(-MAX_OMEGA, Math.min(MAX_OMEGA, Number.isFinite(b.omega) ? b.omega : 0));
    if (speed > maxSpeedObserved) maxSpeedObserved = speed;
    kineticEnergy += 0.5 * b.mass * (speed * speed);
    if (speed > SLEEP_SPEED_THRESHOLD || Math.abs(b.omega) > SLEEP_OMEGA_THRESHOLD) {
      anyAwake = true;
    }
  }

  const sleeping = allSpawned && !grabTarget && !config.zeroG && !anyAwake;
  return {
    activeCount,
    allSpawned,
    kineticEnergy,
    maxSpeedObserved,
    sleeping,
    blasts,
  };
}

export function computeKineticEnergy(bodies: DiscBody[]): number {
  let total = 0;
  for (const b of bodies) {
    if (!b.spawned) continue;
    total += 0.5 * b.mass * (b.vx * b.vx + b.vy * b.vy);
  }
  return total;
}

export function applyCrateShake(bodies: DiscBody[], seed = Date.now()): void {
  const rng = makeRng(seed >>> 0);
  for (const b of bodies) {
    if (!b.spawned) continue;
    b.vx += (rng() - 0.5) * 760;
    b.vy -= 380 + rng() * 380;
    b.omega = Math.max(-MAX_NORMAL_OMEGA, Math.min(MAX_NORMAL_OMEGA, b.omega + (rng() - 0.5) * 6));
    const clamped = clampVelocity(b.vx, b.vy);
    b.vx = clamped.vx;
    b.vy = clamped.vy;
  }
}

export function applyEmptySpaceRipple(
  bodies: DiscBody[],
  x: number,
  y: number,
  radius = 190,
  strength = 760,
): void {
  const safeR = Math.max(40, radius);
  for (const b of bodies) {
    if (!b.spawned || b.grabbed) continue;
    const dx = b.x - x;
    const dy = b.y - y;
    const dist = Math.hypot(dx, dy);
    if (dist >= safeR) continue;
    const falloff = 1 - dist / safeR;
    const boost = falloff * falloff * strength;
    const nx = dist > 0.001 ? dx / dist : 0;
    const ny = dist > 0.001 ? dy / dist : -1;
    b.vx += nx * boost;
    b.vy += ny * boost;
    b.omega = Math.max(
      -MAX_NORMAL_OMEGA,
      Math.min(MAX_NORMAL_OMEGA, b.omega + (nx >= 0 ? 1 : -1) * falloff * 3.2),
    );
    const clamped = clampVelocity(b.vx, b.vy);
    b.vx = clamped.vx;
    b.vy = clamped.vy;
  }
}

export function toggleZeroGImpulse(
  bodies: DiscBody[],
  enteringZeroG: boolean,
  seed = Date.now(),
): void {
  if (!enteringZeroG) return;
  const rng = makeRng(seed >>> 0);
  for (const b of bodies) {
    if (!b.spawned) continue;
    b.vx += (rng() - 0.5) * 200;
    b.vy -= 110 + rng() * 190;
    b.omega = Math.max(-MAX_NORMAL_OMEGA, Math.min(MAX_NORMAL_OMEGA, b.omega + (rng() - 0.5) * 4.5));
    const clamped = clampVelocity(b.vx, b.vy);
    b.vx = clamped.vx;
    b.vy = clamped.vy;
  }
}
