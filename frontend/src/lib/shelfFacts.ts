import type { LabelInfo, SeriesMediaType } from "../types";
import { cleanArtistName } from "./format";
import { classifyReleasePressing, type PressingBreakdownItem } from "./pressingBreakdown";

export interface ShelfFactsItem extends PressingBreakdownItem {
  labels?: LabelInfo[] | null;
  series?: { name: string; media_type: SeriesMediaType } | null;
  track_titles?: string[] | null;
  num_for_sale?: number | null;
}

export interface FactBucket {
  label: string;
  count: number;
}

export interface ShelfFacts {
  records: number;
  discs: number;
  colored_pct: number;
  tracks: number;
  numbered: number;
  /** Releases with no copies for sale, or null when listing counts aren't available (showcase). */
  off_market: number | null;
  shelf_width_cm: number;
  weight_kg: number;
  kallax_cubes: number;
  media_split: FactBucket[];
  top_franchises: FactBucket[];
  top_labels: FactBucket[];
}

/** Inner width of one IKEA Kallax cube. */
export const KALLAX_CUBE_CM = 33;
const TOP_COUNT = 5;

export const MEDIA_SPLIT_ORDER = ["Anime", "Game", "Movie", "TV", "Other", "Untagged"] as const;
const MEDIA_SPLIT_LABELS: Record<SeriesMediaType, string> = {
  anime: "Anime",
  game: "Game",
  movie: "Movie",
  tv: "TV",
  other: "Other",
};

// Rough grams and millimetres of shelf for each part of a record.
const DISC_BY_SIZE = {
  "12": { g: 140, mm: 1.6 },
  "10": { g: 100, mm: 1.5 },
  "7": { g: 40, mm: 1.3 },
} as const;
const HEAVY_DISC = { 180: { g: 180, mm: 2.0 }, 200: { g: 200, mm: 2.2 } } as const;
const INNER_SLEEVE = { g: 10, mm: 0.2 };
const OUTER_SLEEVE = { g: 8, mm: 0.15 };
const JACKET = {
  single: { g: 110, mm: 2 },
  gatefold: { g: 220, mm: 3.5 },
  trifold: { g: 330, mm: 5 },
};
const BOX = { g: 500, mm: 15 };

const HEAVY_200_RE = /\b200\s*g(?:ram)?\b/i;
const HEAVY_180_RE = /\b(?:180\s*g(?:ram)?|heavyweight)\b/i;
const TRIFOLD_RE = /\btrifold\b/i;
const GATEFOLD_RE = /\bgatefold\b/i;

/** Estimated weight and spine width of one release on the shelf. */
export function estimateReleaseFootprint(
  item: PressingBreakdownItem,
  discCount: number,
  isBoxSet: boolean,
): { g: number; mm: number } {
  const formats = item.formats ?? [];
  const text = formats
    .flatMap((f) => [String(f.text ?? ""), ...(f.descriptions ?? []).map(String)])
    .join(" ");
  const descs = new Set(
    formats.flatMap((f) => (f.descriptions ?? []).map((d) => String(d).trim().toLowerCase())),
  );
  const size =
    descs.has('12"') || descs.has("lp")
      ? "12"
      : descs.has('10"')
        ? "10"
        : descs.has('7"')
          ? "7"
          : "12";
  const heavy = HEAVY_200_RE.test(text) ? 200 : HEAVY_180_RE.test(text) ? 180 : null;
  const disc = heavy !== null && size === "12" ? HEAVY_DISC[heavy] : DISC_BY_SIZE[size];
  const jacket = TRIFOLD_RE.test(text)
    ? JACKET.trifold
    : GATEFOLD_RE.test(text)
      ? JACKET.gatefold
      : JACKET.single;

  let g = discCount * (disc.g + INNER_SLEEVE.g) + jacket.g + OUTER_SLEEVE.g;
  let mm = discCount * (disc.mm + INNER_SLEEVE.mm) + jacket.mm + OUTER_SLEEVE.mm;
  if (isBoxSet) {
    g += BOX.g;
    mm += BOX.mm;
  }
  return { g, mm };
}

function topBuckets(counts: Map<string, number>): FactBucket[] {
  return Array.from(counts)
    .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, TOP_COUNT)
    .map(([label, count]) => ({ label, count }));
}

export function computeShelfFacts(items: ShelfFactsItem[]): ShelfFacts {
  let discs = 0;
  let colored = 0;
  let tracks = 0;
  let numbered = 0;
  let offMarket = 0;
  let hasListingCounts = false;
  let grams = 0;
  let millimetres = 0;
  const mediaSplit = new Map<string, number>();
  const franchises = new Map<string, number>();
  const labels = new Map<string, number>();

  for (const item of items) {
    const pressing = classifyReleasePressing(item);
    discs += pressing.discCount;
    if (pressing.finish !== "Classic Black") colored += 1;
    if (pressing.traits.includes("Numbered")) numbered += 1;
    tracks += item.track_titles?.length ?? 0;
    if (typeof item.num_for_sale === "number") {
      hasListingCounts = true;
      if (item.num_for_sale === 0) offMarket += 1;
    }

    const footprint = estimateReleaseFootprint(
      item,
      pressing.discCount,
      pressing.traits.includes("Box Set"),
    );
    grams += footprint.g;
    millimetres += footprint.mm;

    const series = item.series ?? null;
    const media = series ? MEDIA_SPLIT_LABELS[series.media_type] ?? "Other" : "Untagged";
    mediaSplit.set(media, (mediaSplit.get(media) ?? 0) + 1);
    const franchise = series?.name?.trim();
    if (franchise) franchises.set(franchise, (franchises.get(franchise) ?? 0) + 1);
    const label = cleanArtistName(String(item.labels?.[0]?.name ?? "")).trim();
    if (label) labels.set(label, (labels.get(label) ?? 0) + 1);
  }

  const widthCm = millimetres / 10;
  return {
    records: items.length,
    discs,
    colored_pct: items.length > 0 ? Math.round((colored / items.length) * 100) : 0,
    tracks,
    numbered,
    off_market: hasListingCounts ? offMarket : null,
    shelf_width_cm: widthCm,
    weight_kg: grams / 1000,
    kallax_cubes: widthCm / KALLAX_CUBE_CM,
    media_split: MEDIA_SPLIT_ORDER.filter((label) => mediaSplit.has(label)).map((label) => ({
      label,
      count: mediaSplit.get(label) ?? 0,
    })),
    top_franchises: topBuckets(franchises),
    top_labels: topBuckets(labels),
  };
}
