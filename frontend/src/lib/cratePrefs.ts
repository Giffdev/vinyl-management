export interface CratePrefs {
  explosionPower: number; // 0.3..4.0
  throwThreshold: number; // 250..1000 px/s
  bounciness: number; // 0.15..0.85
  backdropBrightness: number; // 45..100 %
  linkContrast: number; // 0.5..2.0
  maxVisibleDiscs: number; // 50..1000
}

export const DEFAULT_CRATE_PREFS: CratePrefs = {
  explosionPower: 3.0,
  throwThreshold: 500,
  bounciness: 0.7,
  backdropBrightness: 100,
  linkContrast: 1.2,
  maxVisibleDiscs: 250,
};

export const CRATE_PREFS_STORAGE_KEY = "vinyl-archive:pressing-crate-prefs:v1";

export const CRATE_PREF_BOUNDS = {
  explosionPower: { min: 0.3, max: 4.0, step: 0.1 },
  throwThreshold: { min: 250, max: 1000, step: 25 },
  bounciness: { min: 0.15, max: 0.85, step: 0.05 },
  backdropBrightness: { min: 45, max: 100, step: 5 },
  linkContrast: { min: 0.5, max: 2.0, step: 0.1 },
  maxVisibleDiscs: { min: 50, max: 1000, step: 25 },
} as const;

const RARE_BUCKET_ORDER = [
  "Liquid-Filled",
  "Picture Disc",
  "Glow in the Dark",
  "Splatter",
  "Marble / Swirl / Galaxy",
] as const;

const RARE_BUCKET_RANK = new Map<string, number>(
  RARE_BUCKET_ORDER.map((bucket, idx) => [bucket, idx]),
);

function clampNumber(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
  integer = false,
): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return fallback;
  }
  const clamped = Math.max(min, Math.min(max, raw));
  return integer ? Math.round(clamped) : Math.round(clamped * 100) / 100;
}

export function sanitizeCratePrefs(raw: Partial<CratePrefs> | null | undefined): CratePrefs {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    explosionPower: clampNumber(
      src.explosionPower,
      DEFAULT_CRATE_PREFS.explosionPower,
      CRATE_PREF_BOUNDS.explosionPower.min,
      CRATE_PREF_BOUNDS.explosionPower.max,
    ),
    throwThreshold: clampNumber(
      src.throwThreshold,
      DEFAULT_CRATE_PREFS.throwThreshold,
      CRATE_PREF_BOUNDS.throwThreshold.min,
      CRATE_PREF_BOUNDS.throwThreshold.max,
      true,
    ),
    bounciness: clampNumber(
      src.bounciness,
      DEFAULT_CRATE_PREFS.bounciness,
      CRATE_PREF_BOUNDS.bounciness.min,
      CRATE_PREF_BOUNDS.bounciness.max,
    ),
    backdropBrightness: clampNumber(
      src.backdropBrightness,
      DEFAULT_CRATE_PREFS.backdropBrightness,
      CRATE_PREF_BOUNDS.backdropBrightness.min,
      CRATE_PREF_BOUNDS.backdropBrightness.max,
      true,
    ),
    linkContrast: clampNumber(
      src.linkContrast,
      DEFAULT_CRATE_PREFS.linkContrast,
      CRATE_PREF_BOUNDS.linkContrast.min,
      CRATE_PREF_BOUNDS.linkContrast.max,
    ),
    maxVisibleDiscs: clampNumber(
      src.maxVisibleDiscs,
      DEFAULT_CRATE_PREFS.maxVisibleDiscs,
      CRATE_PREF_BOUNDS.maxVisibleDiscs.min,
      CRATE_PREF_BOUNDS.maxVisibleDiscs.max,
      true,
    ),
  };
}

export function loadCratePrefs(): CratePrefs {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return { ...DEFAULT_CRATE_PREFS };
    }
    const raw = window.localStorage.getItem(CRATE_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CRATE_PREFS };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ...DEFAULT_CRATE_PREFS };
    }
    return sanitizeCratePrefs(parsed as Partial<CratePrefs>);
  } catch {
    return { ...DEFAULT_CRATE_PREFS };
  }
}

export function saveCratePrefs(prefs: CratePrefs): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(
      CRATE_PREFS_STORAGE_KEY,
      JSON.stringify(sanitizeCratePrefs(prefs)),
    );
  } catch {
    // Ignore storage quota or private browsing restrictions
  }
}

export function resetCratePrefs(): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.removeItem(CRATE_PREFS_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

function makeSeededRng(seed: number): () => number {
  let state = (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) >>> 0) || 0x6d2b79f5;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(items: T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function interleaveProportionally<T>(primary: T[], secondary: T[]): T[] {
  if (primary.length === 0) return [...secondary];
  if (secondary.length === 0) return [...primary];
  const total = primary.length + secondary.length;
  const out: T[] = [];
  let i = 0;
  let j = 0;
  for (let step = 0; step < total; step++) {
    const expectedSecondary = Math.floor(((step + 1) * secondary.length) / total);
    if (j < secondary.length && (i >= primary.length || j < expectedSecondary)) {
      out.push(secondary[j++]);
    } else {
      out.push(primary[i++]);
    }
  }
  return out;
}

function packReleaseGroups<T>(groups: T[][], limit: number): T[] {
  const picked: T[] = [];
  for (const group of groups) {
    if (picked.length >= limit) break;
    if (picked.length + group.length <= limit) {
      picked.push(...group);
    } else if (picked.length === 0) {
      // Single multi-LP release exceeds the cap; slice cleanly.
      picked.push(...group.slice(0, limit));
      break;
    }
  }
  return picked;
}

export function sampleCrateEntries<
  T extends { id: string; item: { release_id: number }; bucket: string },
>(entries: T[], maxVisible: number, seed: number): T[] {
  const limit = Math.max(1, Math.floor(maxVisible));
  if (entries.length <= limit) {
    return entries;
  }

  // Group by release_id so multi-LP sibling sets stay complete together.
  const groupMap = new Map<number, T[]>();
  for (const entry of entries) {
    const rid = entry.item.release_id;
    let group = groupMap.get(rid);
    if (!group) {
      group = [];
      groupMap.set(rid, group);
    }
    group.push(entry);
  }
  const allGroups = Array.from(groupMap.values());

  if (seed > 0) {
    const rng = makeSeededRng(seed);
    return packReleaseGroups(seededShuffle(allGroups, rng), limit);
  }

  // seed === 0: prioritize rare finishes first, round-robined across rare buckets
  // so no single large rare bucket crowds out the others, then deterministically
  // sample remaining colored and black release groups for balanced wax variety.
  const rng = makeSeededRng(20261227);
  const rareBuckets: T[][][] = RARE_BUCKET_ORDER.map(() => []);
  const otherColoredGroups: T[][] = [];
  const blackGroups: T[][] = [];

  for (const group of allGroups) {
    let bestRareRank = Infinity;
    let hasNonBlack = false;
    for (const entry of group) {
      const rank = RARE_BUCKET_RANK.get(entry.bucket);
      if (rank !== undefined && rank < bestRareRank) {
        bestRareRank = rank;
      }
      if (entry.bucket !== "Classic Black") {
        hasNonBlack = true;
      }
    }
    if (bestRareRank < Infinity) {
      rareBuckets[bestRareRank].push(group);
    } else if (hasNonBlack) {
      otherColoredGroups.push(group);
    } else {
      blackGroups.push(group);
    }
  }

  const shuffledRareTiers = rareBuckets.map((tier) => seededShuffle(tier, rng));
  const orderedRare: T[][] = [];
  let maxTierLen = 0;
  for (const tier of shuffledRareTiers) {
    if (tier.length > maxTierLen) maxTierLen = tier.length;
  }
  for (let idx = 0; idx < maxTierLen; idx++) {
    for (const tier of shuffledRareTiers) {
      if (idx < tier.length) orderedRare.push(tier[idx]);
    }
  }

  const remaining = interleaveProportionally(
    seededShuffle(otherColoredGroups, rng),
    seededShuffle(blackGroups, rng),
  );

  return packReleaseGroups([...orderedRare, ...remaining], limit);
}
