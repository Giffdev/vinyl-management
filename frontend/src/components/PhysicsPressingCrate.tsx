import {
  ArrowRight,
  Disc3,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Vibrate,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CoverArt } from "./CoverArt";
import {
  applyCrateShake,
  applyEmptySpaceRipple,
  clampVelocity,
  DEFAULT_CRATE_TUNING,
  DEFAULT_GRAVITY_Y,
  spawnBodiesForCrate,
  stepDiscPhysics,
  toggleZeroGImpulse,
  type CrateTuningParams,
  type DiscBody,
} from "../lib/discPhysics";
import { getDiscSprite } from "../lib/discSpriteCache";
import { prefersReducedMotion } from "../lib/useAnimatedMount";
import {
  resolveVinylPressing,
  type VinylDiscSpec,
  type VinylFinish,
} from "../lib/vinylPressing";
import type { ReleaseSummary } from "../types";

interface PhysicsPressingCrateProps {
  items: ReleaseSummary[];
  onOpenRelease: (el: HTMLElement | null, releaseId: number) => void;
}

const FINISH_ORDER = [
  "Liquid-Filled",
  "Picture Disc",
  "Splatter",
  "Marble / Swirl / Galaxy",
  "Translucent / Clear",
  "Solid Colored",
  "Classic Black",
] as const;

type FinishBucket = (typeof FINISH_ORDER)[number];

const FINISH_COLORS: Record<FinishBucket, string> = {
  "Liquid-Filled": "#6eb5c0",
  "Picture Disc": "#c49cd8",
  Splatter: "#d98276",
  "Marble / Swirl / Galaxy": "#9b89c4",
  "Translucent / Clear": "#89b4c4",
  "Solid Colored": "#d6a054",
  "Classic Black": "#4a423a",
};

const FINISH_TO_BUCKET: Record<VinylFinish, FinishBucket> = {
  liquid: "Liquid-Filled",
  picture: "Picture Disc",
  splatter: "Splatter",
  swirl: "Marble / Swirl / Galaxy",
  galaxy: "Marble / Swirl / Galaxy",
  translucent: "Translucent / Clear",
  smoke: "Translucent / Clear",
  solid: "Solid Colored",
  striped: "Solid Colored",
  split: "Solid Colored",
  metallic: "Solid Colored",
  black: "Classic Black",
};

const FINISH_PRIORITY: Record<FinishBucket, number> = {
  "Liquid-Filled": 0,
  "Picture Disc": 1,
  Splatter: 2,
  "Marble / Swirl / Galaxy": 3,
  "Translucent / Clear": 4,
  "Solid Colored": 5,
  "Classic Black": 6,
};

interface CrateDiscEntry {
  id: string;
  item: ReleaseSummary;
  disc: VinylDiscSpec;
  discIdx: number;
  bucket: FinishBucket;
  badge: string | null;
}

interface RippleRing {
  x: number;
  y: number;
  ageMs: number;
  maxAgeMs: number;
  maxR: number;
  kind?: "ripple" | "blast" | "explosion";
  intensity?: number;
  seed?: number;
}

interface PointerSample {
  x: number;
  y: number;
  t: number;
}

type OrientationPermissionCtor = {
  requestPermission?: () => Promise<"granted" | "denied">;
};

type DiscMode = "hero" | "all";

function getChargeArcColor(charge: number): string {
  const c = Math.max(0, Math.min(1, charge));
  let r: number;
  let g: number;
  let b: number;
  if (c < 0.5) {
    const t = c * 2;
    r = Math.round(214 + (244 - 214) * t);
    g = Math.round(160 + (184 - 160) * t);
    b = Math.round(84 + (96 - 84) * t);
  } else {
    const t = (c - 0.5) * 2;
    r = Math.round(244 + (242 - 244) * t);
    g = Math.round(184 + (139 - 184) * t);
    b = Math.round(96 + (102 - 96) * t);
  }
  return `rgb(${r},${g},${b})`;
}

export function PhysicsPressingCrate({ items, onOpenRelease }: PhysicsPressingCrateProps) {
  const [discMode, setDiscMode] = useState<DiscMode>("all");
  const [includeBlack, setIncludeBlack] = useState(true);
  const [finishFilter, setFinishFilter] = useState<"ALL" | FinishBucket>("ALL");
  const [zeroG, setZeroG] = useState(false);
  const [tiltSupported, setTiltSupported] = useState(false);
  const [tiltEnabled, setTiltEnabled] = useState(false);
  const [showTuning, setShowTuning] = useState(false);
  const [tuning, setTuning] = useState<CrateTuningParams>(() => ({ ...DEFAULT_CRATE_TUNING }));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dropNonce, setDropNonce] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const floatingCardRef = useRef<HTMLDivElement | null>(null);
  const openBtnRef = useRef<HTMLButtonElement | null>(null);
  const userDismissedRef = useRef(false);

  const boundsRef = useRef<{ width: number; height: number; dpr: number }>({
    width: 0,
    height: 0,
    dpr: 1,
  });
  const bodiesRef = useRef<DiscBody[]>([]);
  const entryMapRef = useRef<Map<string, CrateDiscEntry>>(new Map());
  const ripplesRef = useRef<RippleRing[]>([]);
  const gravityRef = useRef<{ gx: number; gy: number }>({ gx: 0, gy: DEFAULT_GRAVITY_Y });
  const zeroGRef = useRef(false);
  const tuningRef = useRef<CrateTuningParams>(tuning);
  const selectedIdRef = useRef<string | null>(null);
  const hoveredIdRef = useRef<string | null>(null);
  const grabStartMsRef = useRef<number>(0);
  const grabHoldSecRef = useRef<number>(0);
  const grabTargetRef = useRef<{ id: string; x: number; y: number } | null>(null);
  const dragStateRef = useRef<{
    pointerId: number | null;
    kind: "disc" | "empty" | null;
    bodyId: string | null;
    startX: number;
    startY: number;
    startTime: number;
    moved: number;
    wasAlreadySelected: boolean;
    samples: PointerSample[];
    lastRippleMs: number;
  }>({
    pointerId: null,
    kind: null,
    bodyId: null,
    startX: 0,
    startY: 0,
    startTime: 0,
    moved: 0,
    wasAlreadySelected: false,
    samples: [],
    lastRippleMs: 0,
  });

  const rafRef = useRef<number | null>(null);
  const lastFrameMsRef = useRef<number>(0);
  const dropStartMsRef = useRef<number>(0);
  const sleepingRef = useRef<boolean>(false);

  useEffect(() => {
    zeroGRef.current = zeroG;
  }, [zeroG]);

  useEffect(() => {
    tuningRef.current = tuning;
  }, [tuning]);

  const updateTuning = useCallback((key: keyof CrateTuningParams, value: number) => {
    setTuning((prev) => {
      const next = { ...prev, [key]: value };
      tuningRef.current = next;
      return next;
    });
  }, []);

  const resetTuning = useCallback(() => {
    const next = { ...DEFAULT_CRATE_TUNING };
    tuningRef.current = next;
    setTuning(next);
  }, []);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    if (typeof window !== "undefined" && "DeviceOrientationEvent" in window) {
      setTiltSupported(true);
    }
  }, []);

  const { heroPool, allLpsPool } = useMemo((): {
    heroPool: CrateDiscEntry[];
    allLpsPool: CrateDiscEntry[];
  } => {
    const heroes: CrateDiscEntry[] = [];
    const all: CrateDiscEntry[] = [];
    for (const item of items) {
      const spec = resolveVinylPressing(item.formats, item.pressing_override);
      const discs = spec.discs;
      if (discs.length === 0) continue;
      let bestIdx = 0;
      let bestPrio = 99;
      discs.forEach((disc, idx) => {
        const bucket = FINISH_TO_BUCKET[disc.finish] ?? "Classic Black";
        const prio = FINISH_PRIORITY[bucket];
        if (prio < bestPrio) {
          bestPrio = prio;
          bestIdx = idx;
        }
        const discBadge =
          discs.length >= 2
            ? `LP ${idx + 1}/${discs.length}`
            : spec.packaging === "boxset"
              ? "BOX"
              : null;
        all.push({
          id: `${item.release_id}-${idx}`,
          item,
          disc,
          discIdx: idx,
          bucket,
          badge: discBadge,
        });
      });
      const heroDisc = discs[bestIdx];
      const heroBadge =
        spec.packaging === "boxset"
          ? "BOX"
          : discs.length >= 2
            ? `${discs.length}LP`
            : null;
      heroes.push({
        id: `${item.release_id}-${bestIdx}`,
        item,
        disc: heroDisc,
        discIdx: bestIdx,
        bucket: FINISH_TO_BUCKET[heroDisc.finish] ?? "Classic Black",
        badge: heroBadge,
      });
    }
    const sortEntries = (list: CrateDiscEntry[]) =>
      list.sort(
        (a, b) =>
          FINISH_PRIORITY[a.bucket] - FINISH_PRIORITY[b.bucket] ||
          a.item.title.localeCompare(b.item.title) ||
          a.discIdx - b.discIdx,
      );
    return { heroPool: sortEntries(heroes), allLpsPool: sortEntries(all) };
  }, [items]);

  const activePool = discMode === "hero" ? heroPool : allLpsPool;

  const finishMix = useMemo(() => {
    const counts = new Map<FinishBucket, number>();
    for (const bucket of FINISH_ORDER) counts.set(bucket, 0);
    for (const entry of activePool) {
      counts.set(entry.bucket, (counts.get(entry.bucket) ?? 0) + 1);
    }
    const total = activePool.length;
    return FINISH_ORDER.map((label) => {
      const count = counts.get(label) ?? 0;
      return {
        label,
        count,
        pct: total > 0 ? (count / total) * 100 : 0,
        color: FINISH_COLORS[label],
      };
    });
  }, [activePool]);

  const coloredCount = useMemo(
    () => activePool.filter((e) => e.bucket !== "Classic Black").length,
    [activePool],
  );

  const visibleEntries = useMemo(() => {
    return activePool.filter((entry) => {
      if (finishFilter !== "ALL") return entry.bucket === finishFilter;
      if (!includeBlack && entry.bucket === "Classic Black") return false;
      return true;
    });
  }, [activePool, finishFilter, includeBlack]);

  const selectedEntry = useMemo(
    () => (selectedId ? visibleEntries.find((e) => e.id === selectedId) ?? null : null),
    [visibleEntries, selectedId],
  );

  const siblingCount = useMemo(() => {
    if (!selectedEntry) return 0;
    return visibleEntries.filter(
      (e) => e.item.release_id === selectedEntry.item.release_id,
    ).length;
  }, [visibleEntries, selectedEntry]);

  const drawFrameRef = useRef<() => void>(() => {});
  const startLoopRef = useRef<() => void>(() => {});

  const handleSpriteReady = useCallback(() => {
    drawFrameRef.current();
  }, []);

  const drawFrame = useCallback(() => {
    const canvas = canvasRef.current;
    const { width, height, dpr } = boundsRef.current;
    if (width <= 0 || height <= 0) return;

    const bodies = bodiesRef.current;
    const entryMap = entryMapRef.current;
    const selId = selectedIdRef.current;
    const hovId = hoveredIdRef.current;
    const selectedReleaseId = selId ? (entryMap.get(selId)?.item.release_id ?? null) : null;
    const hoveredReleaseId = hovId ? (entryMap.get(hovId)?.item.release_id ?? null) : null;
    const holdSec = grabHoldSecRef.current;
    let grabbedBody: DiscBody | null = null;
    let selectedBody: DiscBody | null = null;
    const siblingBodies: DiscBody[] = [];

    for (const body of bodies) {
      if (!body.spawned) continue;
      if (body.id === selId) {
        selectedBody = body;
      }
      if (
        selectedReleaseId !== null &&
        body.releaseId === selectedReleaseId &&
        body.id !== selId
      ) {
        siblingBodies.push(body);
      }
      if (body.grabbed) {
        grabbedBody = body;
      }
    }

    // Zero-rerender 60fps floating card positioning + tether geometry
    let tether: {
      sx: number;
      sy: number;
      anchorX: number;
      anchorY: number;
      color: string;
    } | null = null;
    const card = floatingCardRef.current;
    if (card) {
      if (!selectedBody || !selId) {
        card.style.visibility = "hidden";
        card.style.opacity = "0";
        card.style.pointerEvents = "none";
      } else {
        const cardW = card.offsetWidth || 280;
        const cardH = card.offsetHeight || 56;
        const discDrawR = selectedBody.grabbed ? selectedBody.r * 1.12 : selectedBody.r;
        const isGrabbingSel = Boolean(
          grabTargetRef.current && grabTargetRef.current.id === selId,
        );

        let cardY = selectedBody.y - discDrawR - cardH - 18;
        const flippedBelow = cardY < 8;
        if (flippedBelow) {
          cardY = Math.min(height - cardH - 8, selectedBody.y + discDrawR + 18);
        }
        const cardX = Math.max(8, Math.min(width - cardW - 8, selectedBody.x - cardW / 2));

        card.style.transform = `translate3d(${cardX.toFixed(1)}px, ${cardY.toFixed(1)}px, 0)`;
        card.style.visibility = "visible";
        card.style.opacity = isGrabbingSel ? "0.18" : "1";
        card.style.pointerEvents = isGrabbingSel ? "none" : "auto";

        const anchorX = cardX + cardW / 2;
        const anchorY = flippedBelow ? cardY : cardY + cardH;
        const dx = anchorX - selectedBody.x;
        const dy = anchorY - selectedBody.y;
        const dist = Math.hypot(dx, dy);
        if (dist > discDrawR + 4) {
          tether = {
            sx: selectedBody.x + (dx / dist) * (discDrawR + 1.5),
            sy: selectedBody.y + (dy / dist) * (discDrawR + 1.5),
            anchorX,
            anchorY,
            color: isGrabbingSel ? "rgba(214,160,84,0.22)" : "rgba(214,160,84,0.68)",
          };
        }
      }
    }

    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Warm espresso crate interior (crisp lines, zero blur)
    const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
    bgGrad.addColorStop(0, "#120f0c");
    bgGrad.addColorStop(0.82, "#19140f");
    bgGrad.addColorStop(1, "#221a13");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Faint vertical crate slat lines
    ctx.strokeStyle = "rgba(242,236,225,0.035)";
    ctx.lineWidth = 1;
    const slatStep = Math.max(64, width / 10);
    for (let sx = slatStep; sx < width; sx += slatStep) {
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, height);
      ctx.stroke();
    }

    // Subtle wooden floor lip highlight
    ctx.fillStyle = "rgba(214,160,84,0.08)";
    ctx.fillRect(0, height - 3, width, 3);

    // Empty-space tap ripples, charged bowling blasts & full-charge explosions (zero blur)
    for (const ring of ripplesRef.current) {
      const progress = Math.min(1, ring.ageMs / ring.maxAgeMs);
      if (ring.kind === "explosion") {
        const intensity = Math.max(0.8, ring.intensity ?? 1.5);
        const eased = 1 - Math.pow(1 - progress, 3);
        const outerR = 16 + eased * ring.maxR;
        const midR = Math.max(10, outerR * 0.72);
        const innerR = Math.max(6, outerR * 0.44);
        const fade = 1 - progress;

        // Triple crisp expanding shockwave rings
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, outerR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(242,109,91,${(fade * 0.92).toFixed(3)})`;
        ctx.lineWidth = Math.max(1.2, (4.2 - progress * 2.6) * (0.75 + intensity * 0.2));
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(ring.x, ring.y, midR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(244,184,96,${(fade * 0.85).toFixed(3)})`;
        ctx.lineWidth = Math.max(1, 3.0 - progress * 1.8);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(ring.x, ring.y, innerR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(214,160,84,${(fade * 0.78).toFixed(3)})`;
        ctx.lineWidth = Math.max(0.9, 2.2 - progress * 1.2);
        ctx.stroke();

        // 14 crisp radial debris spark lines
        const seed = ring.seed ?? 0;
        const sparkCount = 14;
        ctx.lineCap = "round";
        for (let si = 0; si < sparkCount; si++) {
          const jitter = Math.sin(seed + si * 12.9898) * 0.14;
          const ang = (si / sparkCount) * Math.PI * 2 + jitter;
          const reachScale = 0.78 + 0.34 * ((Math.sin(seed * 0.3 + si * 78.233) + 1) * 0.5);
          const r0 = ring.maxR * (0.1 + eased * 0.68) * reachScale;
          const len = (14 + 18 * Math.min(2, intensity)) * (1 - progress * 0.58);
          const r1 = r0 + len;
          const cos = Math.cos(ang);
          const sin = Math.sin(ang);
          ctx.beginPath();
          ctx.moveTo(ring.x + cos * r0, ring.y + sin * r0);
          ctx.lineTo(ring.x + cos * r1, ring.y + sin * r1);
          ctx.strokeStyle =
            si % 2 === 0
              ? `rgba(242,109,91,${(fade * 0.95).toFixed(3)})`
              : `rgba(244,184,96,${(fade * 0.92).toFixed(3)})`;
          ctx.lineWidth = Math.max(1.1, 2.4 - progress * 1.2);
          ctx.stroke();
        }
        ctx.lineCap = "butt";
      } else if (ring.kind === "blast") {
        const intensity = ring.intensity ?? 0.7;
        const eased = 1 - (1 - progress) * (1 - progress);
        const outerR = 14 + eased * ring.maxR;
        const innerR = Math.max(8, outerR * 0.72);
        const outerAlpha = (1 - progress) * (0.65 + intensity * 0.25);
        const innerAlpha = (1 - progress) * (0.5 + intensity * 0.2);

        ctx.beginPath();
        ctx.arc(ring.x, ring.y, outerR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(242,139,102,${outerAlpha.toFixed(3)})`;
        ctx.lineWidth = (2.8 - progress * 1.4) * (0.85 + intensity * 0.35);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(ring.x, ring.y, innerR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(214,160,84,${innerAlpha.toFixed(3)})`;
        ctx.lineWidth = 1.8 * (1 - progress * 0.45);
        ctx.stroke();
      } else {
        const radius = 12 + progress * ring.maxR;
        const alpha = (1 - progress) * 0.48;
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(214,160,84,${alpha.toFixed(3)})`;
        ctx.lineWidth = 1.6 * (1 - progress * 0.5);
        ctx.stroke();
      }
    }

    const renderBody = (body: DiscBody) => {
      const entry = entryMap.get(body.id);
      if (!entry) return;
      const scale = body.grabbed ? 1.12 : 1;
      const drawR = body.r * scale;

      // Crisp dark offset disc shadow (zero blur)
      ctx.beginPath();
      ctx.arc(
        body.x + (body.grabbed ? 4 : 2),
        body.y + (body.grabbed ? 6 : 3),
        drawR,
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = body.grabbed ? "rgba(0,0,0,0.44)" : "rgba(0,0,0,0.32)";
      ctx.fill();

      const sprite = getDiscSprite(
        {
          releaseId: entry.item.release_id,
          discIdx: entry.discIdx,
          disc: entry.disc,
          coverSrc: entry.item.cover_image,
        },
        handleSpriteReady,
      );

      ctx.save();
      ctx.translate(body.x, body.y);
      ctx.rotate(body.angle);
      if (sprite) {
        ctx.drawImage(sprite, -drawR, -drawR, drawR * 2, drawR * 2);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, drawR, 0, Math.PI * 2);
        ctx.fillStyle = entry.disc.base || "#2b2520";
        ctx.fill();
      }
      ctx.restore();

      // Spin-motion streaks on released high-spin discs (zero blur)
      if (!body.grabbed && Math.abs(body.omega) > 7.5) {
        const streakR = drawR + 2.5;
        const hot = Math.abs(body.omega) > 16;
        const arcSpan = hot ? 1.15 : 0.85;
        const streakColor = hot ? "#f28b66" : "rgba(244,184,96,0.75)";
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.strokeStyle = streakColor;

        ctx.beginPath();
        ctx.arc(body.x, body.y, streakR, body.angle, body.angle + arcSpan);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(
          body.x,
          body.y,
          streakR,
          body.angle + Math.PI,
          body.angle + Math.PI + arcSpan,
        );
        ctx.stroke();
        ctx.lineCap = "butt";
      }

      // Active / grabbed ring & hold-to-charge spin arc (non-grabbed highlight rings drawn in overlay pass)
      if (body.grabbed) {
        ctx.beginPath();
        ctx.arc(body.x, body.y, drawR + 1.5, 0, Math.PI * 2);
        ctx.strokeStyle = "#d6a054";
        ctx.lineWidth = 2.6;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(body.x, body.y, drawR + 3.2, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(242,236,225,0.75)";
        ctx.lineWidth = 1;
        ctx.stroke();

        // Crisp hold-to-charge spin arc (zero blur)
        const charge = body.chargeLevel ?? 0;
        if (holdSec >= 0.1 || charge > 0) {
          const armed = Boolean(body.armedExplosion);
          const arcR = drawR + 4.5;
          ctx.beginPath();
          ctx.arc(body.x, body.y, arcR, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(242,236,225,0.16)";
          ctx.lineWidth = 2.4;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(
            body.x,
            body.y,
            arcR,
            -Math.PI / 2,
            -Math.PI / 2 + charge * Math.PI * 2,
          );
          ctx.strokeStyle = armed ? "#f26d5b" : getChargeArcColor(charge);
          ctx.lineWidth = armed ? 3.5 : 3;
          ctx.lineCap = "round";
          ctx.stroke();
          ctx.lineCap = "butt";

          if (armed) {
            const pulseR = drawR + 8.5 + Math.sin(performance.now() * 0.018) * 1.6;
            ctx.save();
            ctx.setLineDash([5, 4]);
            ctx.beginPath();
            ctx.arc(body.x, body.y, pulseR, 0, Math.PI * 2);
            ctx.strokeStyle = "#f26d5b";
            ctx.lineWidth = 1.9;
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();
          }
        }
      }
    };

    for (const body of bodies) {
      if (!body.spawned || body.grabbed) continue;
      renderBody(body);
    }

    // Crisp overlay pass for hovered & sibling highlight rings so neighbor shadows never clip them
    if (hoveredReleaseId !== null && hoveredReleaseId !== selectedReleaseId) {
      for (const body of bodies) {
        if (!body.spawned || body.grabbed || body.releaseId !== hoveredReleaseId) continue;
        ctx.beginPath();
        ctx.arc(body.x, body.y, body.r + 1.2, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(242,236,225,0.68)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // Dashed brass constellation connectors linking primary selected disc to sibling LPs
    if (selectedBody && siblingBodies.length > 0) {
      const primR = selectedBody.grabbed ? selectedBody.r * 1.12 : selectedBody.r;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = "rgba(214,160,84,0.45)";
      ctx.lineWidth = 1.25;
      for (const sib of siblingBodies) {
        const sibR = sib.grabbed ? sib.r * 1.12 : sib.r;
        const dx = sib.x - selectedBody.x;
        const dy = sib.y - selectedBody.y;
        const dist = Math.hypot(dx, dy);
        if (dist > primR + sibR + 4) {
          ctx.beginPath();
          ctx.moveTo(
            selectedBody.x + (dx / dist) * (primR + 2),
            selectedBody.y + (dy / dist) * (primR + 2),
          );
          ctx.lineTo(
            sib.x - (dx / dist) * (sibR + 2),
            sib.y - (dy / dist) * (sibR + 2),
          );
          ctx.stroke();
        }
      }
      ctx.setLineDash([]);
      ctx.restore();
    }

    for (const sib of siblingBodies) {
      if (sib.grabbed) continue;
      ctx.beginPath();
      ctx.arc(sib.x, sib.y, sib.r + 1.4, 0, Math.PI * 2);
      ctx.strokeStyle = "#d6a054";
      ctx.lineWidth = 2.0;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(sib.x, sib.y, sib.r + 3.0, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(242,236,225,0.45)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    if (selectedBody && !selectedBody.grabbed) {
      ctx.beginPath();
      ctx.arc(selectedBody.x, selectedBody.y, selectedBody.r + 1.5, 0, Math.PI * 2);
      ctx.strokeStyle = "#d6a054";
      ctx.lineWidth = 2.4;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(selectedBody.x, selectedBody.y, selectedBody.r + 3.2, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(242,236,225,0.75)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    if (grabbedBody) {
      renderBody(grabbedBody);
    }

    if (tether) {
      ctx.beginPath();
      ctx.moveTo(tether.sx, tether.sy);
      ctx.lineTo(tether.anchorX, tether.anchorY);
      ctx.strokeStyle = tether.color;
      ctx.lineWidth = 1.25;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(tether.anchorX, tether.anchorY, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = tether.color;
      ctx.fill();
    }

    ctx.restore();
  }, [handleSpriteReady]);

  drawFrameRef.current = drawFrame;

  const startLoop = useCallback(() => {
    sleepingRef.current = false;
    if (rafRef.current !== null) return;
    lastFrameMsRef.current = performance.now();

    const tick = (nowMs: number) => {
      const dt = Math.min(0.0333, Math.max(0.001, (nowMs - lastFrameMsRef.current) / 1000));
      lastFrameMsRef.current = nowMs;

      const { width, height } = boundsRef.current;
      const activeGrab = grabTargetRef.current;
      const holdSec = activeGrab ? Math.max(0, (nowMs - grabStartMsRef.current) / 1000) : 0;
      grabHoldSecRef.current = holdSec;

      const result = stepDiscPhysics(
        bodiesRef.current,
        { width, height },
        {
          gx: gravityRef.current.gx,
          gy: gravityRef.current.gy,
          zeroG: zeroGRef.current,
          grabTarget: activeGrab ? { ...activeGrab, holdSec } : null,
          elapsedMs: nowMs - dropStartMsRef.current,
          tuning: tuningRef.current,
        },
        dt,
      );

      // Feed physics shockwave blasts & full-charge explosions into expanding visual rings
      if (result.blasts.length > 0) {
        for (const blast of result.blasts) {
          if (blast.kind === "explosion") {
            ripplesRef.current.push({
              x: blast.x,
              y: blast.y,
              ageMs: 0,
              maxAgeMs: 640 + Math.min(240, blast.intensity * 90),
              maxR: blast.radius,
              kind: "explosion",
              intensity: blast.intensity,
              seed: blast.x * 17 + blast.y * 31 + nowMs * 0.01,
            });
          } else {
            ripplesRef.current.push({
              x: blast.x,
              y: blast.y,
              ageMs: 0,
              maxAgeMs: 420 + blast.intensity * 180,
              maxR: blast.radius,
              kind: "blast",
              intensity: blast.intensity,
            });
          }
        }
      }

      // Step visual ripples
      const dtMs = dt * 1000;
      const nextRipples: RippleRing[] = [];
      for (const ring of ripplesRef.current) {
        ring.ageMs += dtMs;
        if (ring.ageMs < ring.maxAgeMs) {
          nextRipples.push(ring);
        }
      }
      ripplesRef.current = nextRipples;

      drawFrameRef.current();

      if (result.sleeping && ripplesRef.current.length === 0) {
        sleepingRef.current = true;
        rafRef.current = null;
        return;
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, []);

  startLoopRef.current = startLoop;

  // Rebuild bodies whenever visible filter changes, dropNonce increments, or container size initializes
  const respawnCrate = useCallback(
    (entries: CrateDiscEntry[], width: number, height: number, seedOffset: number) => {
      if (width <= 0 || height <= 0) return;
      const map = new Map<string, CrateDiscEntry>();
      entries.forEach((e) => map.set(e.id, e));
      entryMapRef.current = map;

      bodiesRef.current = spawnBodiesForCrate(
        entries.map((e) => ({
          id: e.id,
          releaseId: e.item.release_id,
          discIdx: e.discIdx,
          finishBucket: e.bucket,
        })),
        { width, height },
        {
          reducedMotion: prefersReducedMotion(),
          seedOffset,
          gx: gravityRef.current.gx,
          gy: gravityRef.current.gy,
        },
      );
      ripplesRef.current = [];
      dropStartMsRef.current = performance.now();
      grabTargetRef.current = null;
      grabHoldSecRef.current = 0;
      drawFrameRef.current();
      if (!prefersReducedMotion() || zeroGRef.current) {
        startLoopRef.current();
      }
    },
    [],
  );

  useEffect(() => {
    setSelectedId((cur) => {
      if (cur && visibleEntries.some((e) => e.id === cur)) return cur;
      if (cur === null && userDismissedRef.current) return null;
      return visibleEntries[0]?.id ?? null;
    });
  }, [visibleEntries]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
    drawFrameRef.current();
  }, [selectedId, selectedEntry]);

  const visibleEntriesRef = useRef<CrateDiscEntry[]>(visibleEntries);
  const dropNonceRef = useRef<number>(dropNonce);

  useEffect(() => {
    visibleEntriesRef.current = visibleEntries;
    dropNonceRef.current = dropNonce;
  }, [visibleEntries, dropNonce]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const applyResize = (w: number, h: number) => {
      const width = Math.max(120, Math.floor(w));
      const height = Math.max(180, Math.floor(h));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const prev = boundsRef.current;
      const sizeChanged = Math.abs(prev.width - width) > 4 || Math.abs(prev.height - height) > 4;
      boundsRef.current = { width, height, dpr };
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      if (sizeChanged) {
        respawnCrate(visibleEntriesRef.current, width, height, dropNonceRef.current + 1);
      } else {
        drawFrameRef.current();
      }
    };

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver((entries) => {
            const box = entries[0]?.contentRect;
            if (box) applyResize(box.width, box.height);
          })
        : null;
    observer?.observe(container);

    return () => {
      observer?.disconnect();
    };
  }, [respawnCrate]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    visibleEntriesRef.current = visibleEntries;
    dropNonceRef.current = dropNonce;

    let { width, height } = boundsRef.current;
    if (width === 0) {
      const rect = container.getBoundingClientRect();
      width = Math.max(120, Math.floor(rect.width || container.clientWidth));
      height = Math.max(180, Math.floor(rect.height || container.clientHeight));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      boundsRef.current = { width, height, dpr };
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    respawnCrate(visibleEntries, width, height, dropNonce + 1);
  }, [visibleEntries, dropNonce, respawnCrate]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  // Device orientation tilt gravity
  useEffect(() => {
    if (!tiltEnabled) {
      gravityRef.current = { gx: 0, gy: DEFAULT_GRAVITY_Y };
      return;
    }
    const onOrientation = (ev: DeviceOrientationEvent) => {
      const gamma = ev.gamma ?? 0; // left-right [-90, 90]
      const beta = ev.beta ?? 45; // front-back [-180, 180]
      const gx = Math.max(-980, Math.min(980, (gamma / 42) * DEFAULT_GRAVITY_Y));
      const gy = Math.max(-980, Math.min(980, ((beta - 15) / 55) * DEFAULT_GRAVITY_Y));
      gravityRef.current = { gx, gy };
      if (!zeroGRef.current) {
        startLoopRef.current();
      }
    };
    window.addEventListener("deviceorientation", onOrientation);
    return () => window.removeEventListener("deviceorientation", onOrientation);
  }, [tiltEnabled]);

  const handleToggleTilt = useCallback(async () => {
    if (tiltEnabled) {
      setTiltEnabled(false);
      gravityRef.current = { gx: 0, gy: DEFAULT_GRAVITY_Y };
      startLoopRef.current();
      return;
    }
    const ctor = (window as unknown as { DeviceOrientationEvent?: OrientationPermissionCtor })
      .DeviceOrientationEvent;
    if (ctor && typeof ctor.requestPermission === "function") {
      try {
        const res = await ctor.requestPermission();
        if (res !== "granted") return;
      } catch {
        return;
      }
    }
    setZeroG(false);
    setTiltEnabled(true);
    startLoopRef.current();
  }, [tiltEnabled]);

  const handleShake = useCallback(() => {
    applyCrateShake(bodiesRef.current, Date.now());
    startLoopRef.current();
  }, []);

  const handleRedrop = useCallback(() => {
    setZeroG(false);
    zeroGRef.current = false;
    userDismissedRef.current = false;
    setDropNonce((n) => n + 1);
  }, []);

  const handleToggleZeroG = useCallback(() => {
    setZeroG((cur) => {
      const next = !cur;
      zeroGRef.current = next;
      toggleZeroGImpulse(bodiesRef.current, next, Date.now());
      startLoopRef.current();
      return next;
    });
  }, []);

  const getCanvasPoint = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  }, []);

  const findHitBody = useCallback((x: number, y: number): DiscBody | null => {
    const bodies = bodiesRef.current;
    for (let i = bodies.length - 1; i >= 0; i--) {
      const b = bodies[i];
      if (!b.spawned) continue;
      if (Math.hypot(x - b.x, y - b.y) <= b.r + 3) {
        return b;
      }
    }
    return null;
  }, []);

  const pushRipple = useCallback((x: number, y: number, strength = 740) => {
    applyEmptySpaceRipple(bodiesRef.current, x, y, 190, strength);
    ripplesRef.current.push({ x, y, ageMs: 0, maxAgeMs: 420, maxR: 135 });
    startLoopRef.current();
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const pt = getCanvasPoint(e.clientX, e.clientY);
      const hit = findHitBody(pt.x, pt.y);
      const now = performance.now();
      e.currentTarget.setPointerCapture?.(e.pointerId);

      if (hit) {
        const wasAlreadySelected = selectedIdRef.current === hit.id;
        dragStateRef.current = {
          pointerId: e.pointerId,
          kind: "disc",
          bodyId: hit.id,
          startX: pt.x,
          startY: pt.y,
          startTime: now,
          moved: 0,
          wasAlreadySelected,
          samples: [{ x: pt.x, y: pt.y, t: now }],
          lastRippleMs: 0,
        };
        grabStartMsRef.current = now;
        grabHoldSecRef.current = 0;
        grabTargetRef.current = { id: hit.id, x: pt.x, y: pt.y };
        hit.grabbed = true;
        userDismissedRef.current = false;
        setSelectedId(hit.id);
        startLoopRef.current();
      } else {
        dragStateRef.current = {
          pointerId: e.pointerId,
          kind: "empty",
          bodyId: null,
          startX: pt.x,
          startY: pt.y,
          startTime: now,
          moved: 0,
          wasAlreadySelected: false,
          samples: [],
          lastRippleMs: now,
        };
        pushRipple(pt.x, pt.y, 760);
      }
    },
    [getCanvasPoint, findHitBody, pushRipple],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const pt = getCanvasPoint(e.clientX, e.clientY);
      const ds = dragStateRef.current;
      const now = performance.now();

      if (ds.pointerId === e.pointerId && ds.kind === "disc" && ds.bodyId) {
        const d = Math.hypot(pt.x - ds.startX, pt.y - ds.startY);
        if (d > ds.moved) ds.moved = d;
        grabTargetRef.current = { id: ds.bodyId, x: pt.x, y: pt.y };
        ds.samples.push({ x: pt.x, y: pt.y, t: now });
        // Keep ~60ms velocity rolling window
        while (ds.samples.length > 2 && now - ds.samples[0].t > 65) {
          ds.samples.shift();
        }
        startLoopRef.current();
        return;
      }

      if (ds.pointerId === e.pointerId && ds.kind === "empty") {
        if (now - ds.lastRippleMs > 70) {
          ds.lastRippleMs = now;
          pushRipple(pt.x, pt.y, 520);
        }
        return;
      }

      if (e.pointerType === "mouse") {
        const hit = findHitBody(pt.x, pt.y);
        const nextHover = hit?.id ?? null;
        if (hoveredIdRef.current !== nextHover) {
          hoveredIdRef.current = nextHover;
          if (sleepingRef.current) {
            drawFrameRef.current();
          }
        }
      }
    },
    [getCanvasPoint, findHitBody, pushRipple],
  );

  const releasePointer = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
      const ds = dragStateRef.current;
      if (ds.pointerId !== e.pointerId) return;
      e.currentTarget.releasePointerCapture?.(e.pointerId);

      if (ds.kind === "disc" && ds.bodyId) {
        const body = bodiesRef.current.find((b) => b.id === ds.bodyId);
        grabTargetRef.current = null;
        grabHoldSecRef.current = 0;
        if (body) {
          body.grabbed = false;
          const elapsed = performance.now() - ds.startTime;
          const isQuickTap = !cancelled && ds.moved < 7 && elapsed < 280;

          if (isQuickTap) {
            body.vy -= 140;
            body.omega += 4;
            startLoopRef.current();
            if (ds.wasAlreadySelected) {
              const entry = entryMapRef.current.get(body.id);
              if (entry) {
                onOpenRelease(openBtnRef.current, entry.item.release_id);
              }
            }
          } else if (!cancelled && ds.samples.length >= 2) {
            const first = ds.samples[0];
            const last = ds.samples[ds.samples.length - 1];
            const dtSec = Math.max(0.012, (last.t - first.t) / 1000);
            const clamped = clampVelocity(
              (last.x - first.x) / dtSec,
              (last.y - first.y) / dtSec,
            );
            body.vx = clamped.vx;
            body.vy = clamped.vy;
            body.omega += clamped.vx * 0.008;
            startLoopRef.current();
          }
        }
      }

      dragStateRef.current = {
        pointerId: null,
        kind: null,
        bodyId: null,
        startX: 0,
        startY: 0,
        startTime: 0,
        moved: 0,
        wasAlreadySelected: false,
        samples: [],
        lastRippleMs: 0,
      };
    },
    [onOpenRelease],
  );

  const handlePointerLeave = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === "mouse" && dragStateRef.current.pointerId === null) {
      if (hoveredIdRef.current !== null) {
        hoveredIdRef.current = null;
        if (sleepingRef.current) drawFrameRef.current();
      }
    }
  }, []);

  const handleDismissCard = useCallback(() => {
    userDismissedRef.current = true;
    selectedIdRef.current = null;
    setSelectedId(null);
    drawFrameRef.current();
  }, []);

  return (
    <section className="space-y-4">
      {/* Header & physics controls */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 font-mono text-[9.5px] uppercase tracking-[0.1em] text-accent">
            <Disc3 className="h-3.5 w-3.5 shrink-0" />
            <span>Interactive Wax Crate</span>
          </div>
          <h2 className="mt-0.5 font-serif text-xl font-medium text-ink sm:text-2xl">
            Pressing Crate
          </h2>
          <p className="mt-0.5 font-mono text-[10.5px] text-muted">
            Hold to charge (full red ring = explosive throw) · Grind spinning disc into pile
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.06em] lg:flex-nowrap">
          <div
            role="group"
            aria-label="Disc mode"
            className="inline-flex overflow-hidden rounded-[2px] border border-ink/[0.16] bg-canvas-deep font-mono text-[9.5px] uppercase tracking-[0.04em]"
          >
            <button
              type="button"
              aria-pressed={discMode === "hero"}
              onClick={() => {
                userDismissedRef.current = false;
                setDiscMode("hero");
              }}
              className={`whitespace-nowrap px-2 py-1.5 transition ${
                discMode === "hero" ? "bg-accent/15 text-accent" : "text-muted hover:text-ink"
              }`}
            >
              1 Hero / Release
            </button>
            <button
              type="button"
              aria-pressed={discMode === "all"}
              onClick={() => {
                userDismissedRef.current = false;
                setDiscMode("all");
              }}
              className={`whitespace-nowrap border-l border-ink/[0.12] px-2 py-1.5 transition ${
                discMode === "all" ? "bg-accent/15 text-accent" : "text-muted hover:text-ink"
              }`}
            >
              All LPs ({allLpsPool.length})
            </button>
          </div>
          <button
            type="button"
            onClick={handleShake}
            className="inline-flex items-center gap-1.5 rounded-[2px] border border-ink/[0.16] bg-surface/70 px-2.5 py-1.5 text-ink/90 transition hover:border-accent/50 hover:text-accent"
          >
            <Vibrate className="h-3.5 w-3.5" />
            <span>Shake</span>
          </button>
          <button
            type="button"
            onClick={handleRedrop}
            className="inline-flex items-center gap-1.5 rounded-[2px] border border-ink/[0.16] bg-surface/70 px-2.5 py-1.5 text-ink/90 transition hover:border-accent/50 hover:text-accent"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Re-drop</span>
          </button>
          <button
            type="button"
            aria-pressed={zeroG}
            onClick={handleToggleZeroG}
            className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1.5 transition ${
              zeroG
                ? "border-accent/60 bg-accent/20 text-accent"
                : "border-ink/[0.16] bg-surface/70 text-ink/90 hover:border-accent/50 hover:text-accent"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Zero-G</span>
          </button>
          {tiltSupported && (
            <button
              type="button"
              aria-pressed={tiltEnabled}
              onClick={handleToggleTilt}
              className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1.5 transition ${
                tiltEnabled
                  ? "border-accent/60 bg-accent/20 text-accent"
                  : "border-ink/[0.16] bg-surface/70 text-ink/90 hover:border-accent/50 hover:text-accent"
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>Tilt</span>
            </button>
          )}
          <button
            type="button"
            aria-pressed={showTuning}
            onClick={() => setShowTuning((cur) => !cur)}
            className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1.5 transition ${
              showTuning
                ? "border-accent/60 bg-accent/20 text-accent"
                : "border-ink/[0.16] bg-surface/70 text-ink/90 hover:border-accent/50 hover:text-accent"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Tune</span>
          </button>
        </div>
      </div>

      {/* Live Physics Tuning Sliders */}
      {showTuning && (
        <div
          aria-label="Pressing Crate physics tuning"
          className="rounded-[2px] border border-ink/[0.12] bg-[#16120e] px-3 py-2.5"
        >
          <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-center">
            <label className="min-w-0 space-y-1">
              <div className="flex items-center justify-between gap-2 font-mono text-[9.5px] uppercase tracking-[0.05em]">
                <span className="truncate text-muted">Spin Friction</span>
                <span className="shrink-0 text-accent tabular-nums">
                  {tuning.spinFriction.toFixed(1)}×
                </span>
              </div>
              <input
                type="range"
                aria-label="Spin Friction"
                min={0.2}
                max={3.5}
                step={0.1}
                value={tuning.spinFriction}
                onChange={(e) => updateTuning("spinFriction", Number(e.target.value))}
                className="h-1.5 w-full cursor-pointer accent-[#d6a054]"
              />
            </label>

            <label className="min-w-0 space-y-1">
              <div className="flex items-center justify-between gap-2 font-mono text-[9.5px] uppercase tracking-[0.05em]">
                <span className="truncate text-muted">Explosion Power</span>
                <span className="shrink-0 text-accent tabular-nums">
                  {tuning.explosionPower.toFixed(1)}×
                </span>
              </div>
              <input
                type="range"
                aria-label="Explosion Power"
                min={0.3}
                max={4.0}
                step={0.1}
                value={tuning.explosionPower}
                onChange={(e) => updateTuning("explosionPower", Number(e.target.value))}
                className="h-1.5 w-full cursor-pointer accent-[#d6a054]"
              />
            </label>

            <label className="min-w-0 space-y-1">
              <div className="flex items-center justify-between gap-2 font-mono text-[9.5px] uppercase tracking-[0.05em]">
                <span className="truncate text-muted">Charge Speed</span>
                <span className="shrink-0 text-accent tabular-nums">
                  {tuning.chargeSpeed.toFixed(1)}×
                </span>
              </div>
              <input
                type="range"
                aria-label="Charge Speed"
                min={0.5}
                max={3.0}
                step={0.1}
                value={tuning.chargeSpeed}
                onChange={(e) => updateTuning("chargeSpeed", Number(e.target.value))}
                className="h-1.5 w-full cursor-pointer accent-[#d6a054]"
              />
            </label>

            <label className="min-w-0 space-y-1">
              <div className="flex items-center justify-between gap-2 font-mono text-[9.5px] uppercase tracking-[0.05em]">
                <span className="truncate text-muted">Bounciness</span>
                <span className="shrink-0 text-accent tabular-nums">
                  {tuning.bounciness.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                aria-label="Bounciness"
                min={0.15}
                max={0.85}
                step={0.05}
                value={tuning.bounciness}
                onChange={(e) => updateTuning("bounciness", Number(e.target.value))}
                className="h-1.5 w-full cursor-pointer accent-[#d6a054]"
              />
            </label>

            <div className="col-span-2 flex justify-end lg:col-span-1">
              <button
                type="button"
                onClick={resetTuning}
                className="rounded-[2px] border border-ink/[0.16] bg-surface/60 px-2.5 py-1 font-mono text-[9.5px] uppercase tracking-[0.06em] text-muted transition hover:border-accent/50 hover:text-accent"
              >
                Reset
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Finish filter bar + crisp chips */}
      <div className="space-y-2.5">
        <div
          className="flex h-3.5 w-full overflow-hidden rounded-[2px] border border-ink/[0.12] bg-canvas-deep"
          role="img"
          aria-label="Vinyl finish mix segmented bar"
        >
          {finishMix
            .filter((b) => b.count > 0)
            .map((bucket) => {
              const dimmed =
                finishFilter !== "ALL"
                  ? finishFilter !== bucket.label
                  : !includeBlack && bucket.label === "Classic Black";
              return (
                <button
                  key={`c-bar-${bucket.label}`}
                  type="button"
                  onClick={() => {
                    if (bucket.label === "Classic Black") setIncludeBlack(true);
                    setFinishFilter((cur) => (cur === bucket.label ? "ALL" : bucket.label));
                  }}
                  style={{ width: `${bucket.pct}%`, backgroundColor: bucket.color }}
                  title={`${bucket.label}: ${bucket.count} (${bucket.pct.toFixed(1)}%)`}
                  className={`h-full border-r border-canvas/50 transition-opacity last:border-r-0 ${
                    dimmed ? "opacity-25 hover:opacity-65" : "opacity-100"
                  }`}
                />
              );
            })}
        </div>

        <div className="flex flex-wrap gap-1 font-mono text-[9px] uppercase tracking-[0.02em]">
          <button
            type="button"
            aria-pressed={finishFilter === "ALL" && includeBlack}
            onClick={() => {
              setFinishFilter("ALL");
              setIncludeBlack(true);
            }}
            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-[2px] border px-1.5 py-1 transition ${
              finishFilter === "ALL" && includeBlack
                ? "border-accent/55 bg-accent/15 text-accent"
                : "border-ink/[0.14] text-muted hover:border-ink/30 hover:text-ink"
            }`}
          >
            <span>All Discs</span>
            <span className="tabular-nums opacity-75">{activePool.length}</span>
          </button>

          <button
            type="button"
            aria-pressed={finishFilter === "ALL" && !includeBlack}
            onClick={() => {
              setFinishFilter("ALL");
              setIncludeBlack(false);
            }}
            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-[2px] border px-1.5 py-1 transition ${
              finishFilter === "ALL" && !includeBlack
                ? "border-accent/55 bg-accent/15 text-accent"
                : "border-ink/[0.14] text-muted hover:border-ink/30 hover:text-ink"
            }`}
          >
            <span>All Colored</span>
            <span className="tabular-nums opacity-75">{coloredCount}</span>
          </button>

          {finishMix.map((stat) => {
            if (stat.count === 0) return null;
            const active = finishFilter === stat.label;
            return (
              <button
                key={`c-chip-${stat.label}`}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  if (stat.label === "Classic Black") setIncludeBlack(true);
                  setFinishFilter((cur) => (cur === stat.label ? "ALL" : stat.label));
                }}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-[2px] border px-1.5 py-1 transition ${
                  active
                    ? "border-accent/55 bg-accent/15 text-ink"
                    : "border-ink/[0.14] text-muted hover:border-ink/30 hover:text-ink"
                }`}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-[1px] ring-1 ring-ink/15"
                  style={{ backgroundColor: stat.color }}
                  aria-hidden="true"
                />
                <span>{stat.label}</span>
                <span className="tabular-nums opacity-75">{stat.count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Bounded warm walnut/espresso crate canvas (scroll margins around touch-action:none) */}
      <div className="my-3 py-1">
        <div
          ref={containerRef}
          className="relative h-[380px] w-full overflow-hidden rounded-[3px] border-2 border-[#5a4632]/75 bg-[#120f0c] sm:h-[460px] lg:h-[500px]"
        >
          {/* Inner brass/walnut corner rail accent */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-[#d6a054]/25"
          />
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={`Interactive physics vinyl crate containing ${visibleEntries.length} discs`}
            style={{ touchAction: "none" }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={(e) => releasePointer(e, false)}
            onPointerCancel={(e) => releasePointer(e, true)}
            onPointerLeave={handlePointerLeave}
            className="block h-full w-full cursor-grab select-none active:cursor-grabbing"
          />
          {visibleEntries.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center font-serif text-sm italic text-muted">
              No discs match this filter.
            </div>
          )}
          <div className="pointer-events-none absolute left-2.5 top-2 z-10 rounded-[2px] border border-ink/[0.1] bg-[#15120f]/90 px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.06em] text-dim tabular-nums">
            {visibleEntries.length} discs{zeroG ? " · Zero-G" : ""}
          </div>

          {!selectedEntry && visibleEntries.length > 0 && (
            <div className="pointer-events-none absolute bottom-2 left-2.5 z-10 font-mono text-[9.5px] tracking-[0.04em] text-dim/75">
              Tap any disc to inspect · Hold to spin
            </div>
          )}

          {/* Zero-rerender floating follower detail card (opaque, zero blur) */}
          {selectedEntry && (
            <div
              ref={floatingCardRef}
              style={{
                transform: "translate3d(-9999px, -9999px, 0)",
                visibility: "hidden",
                opacity: 0,
                pointerEvents: "none",
                transition: "opacity 120ms ease",
              }}
              className="absolute left-0 top-0 z-20 flex w-[280px] max-w-[calc(100%-16px)] items-center gap-2 rounded-[3px] border border-[#d6a054]/50 bg-[#19140f] p-1.5 shadow-[0_6px_0_rgba(0,0,0,0.35)] sm:w-[304px]"
            >
              <div className="h-9 w-9 shrink-0 overflow-hidden rounded-[2px] border border-ink/[0.14] bg-canvas-deep">
                <CoverArt
                  src={selectedEntry.item.cover_image}
                  title={selectedEntry.item.title}
                  className="h-full w-full"
                  eager
                />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="truncate font-serif text-[12.5px] leading-tight text-ink">
                  {selectedEntry.item.title}
                </h3>
                <div className="mt-0.5 flex min-w-0 items-center gap-1 font-mono text-[9.5px] text-dim">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full ring-1 ring-ink/20"
                    style={{ backgroundColor: FINISH_COLORS[selectedEntry.bucket] }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{selectedEntry.disc.label}</span>
                  {(selectedEntry.badge || siblingCount > 1) && (
                    <span className="shrink-0 rounded-[1px] border border-accent/40 bg-accent/10 px-1 py-0 text-[8px] uppercase tracking-[0.04em] text-accent tabular-nums">
                      {siblingCount > 1
                        ? `${selectedEntry.badge ?? "LP"} · ${siblingCount} lit`
                        : selectedEntry.badge}
                    </span>
                  )}
                </div>
              </div>
              <button
                ref={openBtnRef}
                type="button"
                onClick={(e) => onOpenRelease(e.currentTarget, selectedEntry.item.release_id)}
                className="inline-flex shrink-0 items-center gap-0.5 rounded-[2px] border border-accent/55 bg-accent/15 px-1.5 py-1 font-mono text-[9px] uppercase tracking-[0.05em] text-accent transition hover:bg-accent/25"
              >
                <span>Open</span>
                <ArrowRight className="h-2.5 w-2.5" />
              </button>
              <button
                type="button"
                aria-label="Close disc details"
                onClick={handleDismissCard}
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] text-dim transition hover:bg-ink/10 hover:text-ink"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
