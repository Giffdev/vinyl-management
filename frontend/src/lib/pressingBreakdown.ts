import type { FormatInfo, PressingOverrideRecord, VinylFinishType } from "../types";
import { mediumOfFormat, releaseMedium, VINYL_MEDIUM } from "./media";
import { GLOW_RE, pressingFinishText } from "./vinylPressing";

export interface PublicPressingBucket {
  label: string;
  count: number;
  pct: number;
}

export interface PublicPressingBreakdown {
  total_discs: number;
  colored_count: number;
  standard_black_count: number;
  by_finish: PublicPressingBucket[];
  by_disc_config: PublicPressingBucket[];
  by_edition_trait: PublicPressingBucket[];
}

export interface PressingBreakdownEditionLike {
  edition_number?: string | null;
  edition_total?: number | null;
}

export interface PressingBreakdownItem {
  formats: FormatInfo[];
  pressing_override?: PressingOverrideRecord | null;
  edition?: PressingBreakdownEditionLike | null;
}

export const PRESSING_FINISH_ORDER = [
  "Liquid-Filled",
  "Picture Disc",
  "Glow in the Dark",
  "Splatter",
  "Marble / Swirl / Galaxy",
  "Translucent / Clear",
  "Solid Colored",
  "Classic Black",
] as const;

export type FinishBucket = (typeof PRESSING_FINISH_ORDER)[number];

export const PRESSING_FINISH_COLORS: Record<string, string> = {
  "Liquid-Filled": "#6eb5c0",
  "Picture Disc": "#c49cd8",
  "Glow in the Dark": "#99dd85",
  Splatter: "#d98276",
  "Marble / Swirl / Galaxy": "#9b89c4",
  "Translucent / Clear": "#89b4c4",
  "Solid Colored": "#d6a054",
  "Classic Black": "#4a423a",
} satisfies Record<FinishBucket, string>;

const FINISH_PRIORITY = new Map<string, number>(
  PRESSING_FINISH_ORDER.map((label, idx) => [label, idx]),
);

export function pressingFinishPriority(label: string): number {
  return FINISH_PRIORITY.get(label) ?? PRESSING_FINISH_ORDER.length;
}

const DISC_CONFIG_ORDER = [
  "Box Set",
  "4×LP+",
  "3×LP",
  "2×LP",
  "1×LP",
  '7" / 10"',
] as const;

export const FINISH_TO_BUCKET: Record<string, FinishBucket> = {
  liquid: "Liquid-Filled",
  picture: "Picture Disc",
  glow: "Glow in the Dark",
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
} satisfies Record<VinylFinishType, FinishBucket>;

const VINYL_FORMAT_NAME_RE = /vinyl|\blp\b|12"|10"|7"/i;
const NON_COLOR_NOISE_RE =
  /\b(?:180\s*g(?:ram)?|140\s*g(?:ram)?|150\s*g(?:ram)?|200\s*g(?:ram)?|gatefold|trifold|first\s+pressing|unofficial\s+release|lenticular\s+cover|parallel\s+grooves|special\s+cut|45\s*rpm|33\s*[⅓1/3]*\s*rpm|anniversary|gift\s+box\s+edition|limited\s+edition|deluxe\s+edition|special\s+edition|numbered|reissue|repress|remaster(?:ed)?|etched|heavyweight|edition)\b/gi;
const LIQUID_RE =
  /\b(?:liquid[\s-]*fill(?:ed)?|liquid|oil\s+effect|water[\s-]*fill(?:ed)?|sand[\s-]*fill(?:ed)?)\b/i;
const PICTURE_RE = /\bpicture(?:\s*disc)?\b/i;
const SPLATTER_RE = /\bsplatter\b/i;
const SWIRL_RE = /\b(?:swirl|marbled?|galaxy|cornetto|nebula)\b/i;
const TRANSLUCENT_RE =
  /\b(?:translucent|transparent|transparant|clear|crystal|smok(?:e|y)|haze|fog|frosted|coke\s*bottle)\b/i;
const SOLID_COLOR_RE =
  /\b(?:colou?red|striped|split|metallic|brushed|nugget|opaque|crimson|ruby|blood|oxblood|burgundy|wine|scarlet|cherry|apple|red|coral|salmon|pink|blush|rose|magenta|orange|tangerine|peach|apricot|amber|honey|ochre|gold(?:en)?|lime|yellow|lemon|sunlight|sand|emerald|jade|sage|moss|olive|green|forest|pine|mint|turquoise|aqua|teal|cyan|marine|cerulean|cobalt|navy|indigo|blue|lavender|lilac|purple|violet|plum|velvet|copper|bronze|brown|umber|chocolate|walnut|silver|chrome|gr[ae]y|ash|slate|cream|ivory|bone|chalk|white)\b/i;

const LIMITED_RE = /\blimited\b/i;
const NUMBERED_RE = /\bnumbered\b/i;
const BOX_SET_RE = /\bbox\s*set\b/i;
const DELUXE_RE =
  /\b(?:deluxe|special\s+edition|collector'?s?\s+edition|anniversary|expanded)\b/i;
const HEAVYWEIGHT_RE = /\b(?:180\s*g(?:ram)?|200\s*g(?:ram)?|heavyweight)\b/i;
const GATEFOLD_RE = /\b(?:gatefold|trifold)\b/i;
const RPM_45_RE = /\b45\s*rpm\b/i;
const REMASTER_ETCHED_RE = /\b(?:remaster(?:ed)?|etched|half[\s-]*speed|single\s+sided)\b/i;
const REISSUE_RE = /\b(?:reissue|repress)\b/i;

const DELUXE_DESCS = new Set([
  "deluxe edition",
  "special edition",
  "collector's edition",
  "anniversary edition",
]);
const REMASTER_DESCS = new Set(["remastered", "etched", "half-speed", "single sided"]);
const REISSUE_DESCS = new Set(["reissue", "repress"]);

function hasEditionStamp(edition: PressingBreakdownEditionLike | null | undefined): boolean {
  if (!edition) return false;
  const num = (edition.edition_number ?? "").trim();
  const total =
    typeof edition.edition_total === "number" &&
    Number.isInteger(edition.edition_total) &&
    edition.edition_total > 0
      ? edition.edition_total
      : null;
  return Boolean(num) || total !== null;
}

function classifyFinishFromText(text: string, isPictureDesc = false): string {
  if (LIQUID_RE.test(text)) return "Liquid-Filled";
  if (isPictureDesc || PICTURE_RE.test(text)) return "Picture Disc";
  if (GLOW_RE.test(text)) return "Glow in the Dark";
  if (SPLATTER_RE.test(text)) return "Splatter";
  if (SWIRL_RE.test(text)) return "Marble / Swirl / Galaxy";
  if (TRANSLUCENT_RE.test(text)) return "Translucent / Clear";
  const cleaned = text.replace(NON_COLOR_NOISE_RE, " ");
  if (SOLID_COLOR_RE.test(cleaned)) return "Solid Colored";
  return "Classic Black";
}

function safeQty(rawQty: string | number | null | undefined): number {
  if (rawQty === null || rawQty === undefined) return 1;
  const str = String(rawQty).trim();
  if (!str) return 1;
  const parsed = Number(str);
  if (!Number.isInteger(parsed)) return 1;
  return Math.max(1, parsed);
}

export function classifyReleasePressing(item: PressingBreakdownItem): {
  finish: string;
  discConfig: string;
  discCount: number;
  traits: string[];
} {
  const formats = Array.isArray(item.formats) ? item.formats : [];
  const vinylFormats: FormatInfo[] = [];
  const allNames: string[] = [];
  const allDescs: string[] = [];
  const allTexts: string[] = [];

  for (const fmt of formats) {
    const name = String(fmt?.name ?? "").trim();
    const text = String(fmt?.text ?? "").trim();
    const descs = (fmt?.descriptions ?? [])
      .map((d) => String(d).trim())
      .filter(Boolean);
    if (name) allNames.push(name);
    if (text) allTexts.push(text);
    allDescs.push(...descs);
    if (!name || VINYL_FORMAT_NAME_RE.test(name)) {
      vinylFormats.push(fmt);
    }
  }

  const namesLower = new Set(allNames.map((n) => n.toLowerCase()));
  const descsLower = new Set(allDescs.map((d) => d.toLowerCase()));
  const joinedText = allTexts.join(" ");
  const joinedDescText = allDescs.join(" ");
  const combinedMeta = `${joinedDescText} ${joinedText}`;

  const override = item.pressing_override ?? null;
  const overrideDiscs =
    override && Array.isArray(override.discs) && override.discs.length > 0
      ? override.discs
      : null;

  let discCount: number;
  if (overrideDiscs) {
    discCount = overrideDiscs.length;
  } else if (vinylFormats.length > 0) {
    discCount = vinylFormats.reduce((sum, f) => sum + safeQty(f.qty), 0);
  } else {
    discCount = formats.reduce((sum, f) => sum + safeQty(f.qty), 0) || 1;
  }

  const candidateFinishes: string[] = [];
  if (overrideDiscs) {
    for (const disc of overrideDiscs) {
      const rawFinish = String(disc?.finish ?? "").trim().toLowerCase();
      candidateFinishes.push(FINISH_TO_BUCKET[rawFinish] ?? "Classic Black");
    }
  } else {
    const isPictureDesc = descsLower.has("picture disc");
    const pool = vinylFormats.length > 0 ? vinylFormats : formats;
    for (const fmt of pool) {
      const fmtDescs = new Set(
        (fmt?.descriptions ?? [])
          .map((d) => String(d).trim().toLowerCase())
          .filter(Boolean),
      );
      candidateFinishes.push(
        classifyFinishFromText(
          pressingFinishText(fmt),
          isPictureDesc || fmtDescs.has("picture disc"),
        ),
      );
    }
  }

  let finish = "Classic Black";
  if (candidateFinishes.length > 0) {
    let bestPrio: number = PRESSING_FINISH_ORDER.length;
    for (const label of candidateFinishes) {
      const prio = pressingFinishPriority(label);
      if (prio < bestPrio) {
        bestPrio = prio;
        finish = label;
      }
    }
  }

  const overridePackaging = String(override?.packaging ?? "").trim().toLowerCase();
  const isBoxSet =
    overridePackaging === "boxset" ||
    namesLower.has("box set") ||
    descsLower.has("box set") ||
    BOX_SET_RE.test(joinedText);

  const vinylDescsLower = new Set<string>();
  for (const fmt of vinylFormats) {
    for (const d of fmt?.descriptions ?? []) {
      const trimmed = String(d).trim().toLowerCase();
      if (trimmed) vinylDescsLower.add(trimmed);
    }
  }
  const hasSmallFormat =
    (vinylDescsLower.has('7"') || vinylDescsLower.has('10"')) &&
    !vinylDescsLower.has('12"') &&
    !vinylDescsLower.has("lp");

  let discConfig: string;
  if (isBoxSet) {
    discConfig = "Box Set";
  } else if (discCount >= 4) {
    discConfig = "4×LP+";
  } else if (overridePackaging === "3lp" || discCount === 3) {
    discConfig = "3×LP";
  } else if (overridePackaging === "2lp" || discCount === 2) {
    discConfig = "2×LP";
  } else if (hasSmallFormat) {
    discConfig = '7" / 10"';
  } else {
    discConfig = "1×LP";
  }

  const traits: string[] = [];
  if (descsLower.has("limited edition") || LIMITED_RE.test(joinedText)) {
    traits.push("Limited Edition");
  }
  if (
    descsLower.has("numbered") ||
    NUMBERED_RE.test(joinedText) ||
    hasEditionStamp(item.edition)
  ) {
    traits.push("Numbered");
  }
  if (isBoxSet) {
    traits.push("Box Set");
  }
  if (
    Array.from(DELUXE_DESCS).some((d) => descsLower.has(d)) ||
    DELUXE_RE.test(combinedMeta)
  ) {
    traits.push("Deluxe / Special");
  }
  if (HEAVYWEIGHT_RE.test(combinedMeta)) {
    traits.push("180g Heavyweight");
  }
  if (GATEFOLD_RE.test(combinedMeta)) {
    traits.push("Gatefold");
  }
  if (descsLower.has("45 rpm") || RPM_45_RE.test(joinedText)) {
    traits.push("45 RPM");
  }
  if (
    Array.from(REMASTER_DESCS).some((d) => descsLower.has(d)) ||
    REMASTER_ETCHED_RE.test(combinedMeta)
  ) {
    traits.push("Remastered / Etched");
  }
  if (
    Array.from(REISSUE_DESCS).some((d) => descsLower.has(d)) ||
    REISSUE_RE.test(combinedMeta)
  ) {
    traits.push("Reissue / Repress");
  }

  return { finish, discConfig, discCount, traits };
}

export function computePressingBreakdown(
  items: PressingBreakdownItem[],
): PublicPressingBreakdown {
  const finishCounts = new Map<string, number>();
  const configCounts = new Map<string, number>();
  const traitCounts = new Map<string, number>();

  let totalDiscs = 0;
  let coloredCount = 0;
  let standardBlackCount = 0;

  for (const item of items) {
    const { finish, discConfig, discCount, traits } = classifyReleasePressing(item);
    totalDiscs += discCount;
    if (finish === "Classic Black") {
      standardBlackCount += 1;
    } else {
      coloredCount += 1;
    }
    finishCounts.set(finish, (finishCounts.get(finish) ?? 0) + 1);
    configCounts.set(discConfig, (configCounts.get(discConfig) ?? 0) + 1);
    for (const trait of traits) {
      traitCounts.set(trait, (traitCounts.get(trait) ?? 0) + 1);
    }
  }

  const totalReleases = items.length;
  const pctOf = (count: number) =>
    totalReleases > 0 ? Math.round(((count / totalReleases) * 100) * 10) / 10 : 0;

  const byFinish: PublicPressingBucket[] = PRESSING_FINISH_ORDER.filter(
    (label) => (finishCounts.get(label) ?? 0) > 0,
  ).map((label) => {
    const count = finishCounts.get(label) ?? 0;
    return { label, count, pct: pctOf(count) };
  });

  const byDiscConfig: PublicPressingBucket[] = DISC_CONFIG_ORDER.filter(
    (label) => (configCounts.get(label) ?? 0) > 0,
  ).map((label) => {
    const count = configCounts.get(label) ?? 0;
    return { label, count, pct: pctOf(count) };
  });

  const byEditionTrait: PublicPressingBucket[] = Array.from(traitCounts.entries())
    .map(([label, count]) => ({ label, count, pct: pctOf(count) }))
    .sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));

  return {
    total_discs: totalDiscs,
    colored_count: coloredCount,
    standard_black_count: standardBlackCount,
    by_finish: byFinish,
    by_disc_config: byDiscConfig,
    by_edition_trait: byEditionTrait,
  };
}

export interface MediaBreakdown {
  total_releases: number;
  /** "3 LPs", "2 CDs": the units of each medium, vinyl first. */
  units: string[];
  by_medium: PublicPressingBucket[];
  by_disc_config: PublicPressingBucket[];
  by_edition_trait: PublicPressingBucket[];
}

export const MEDIA_COLORS: Record<string, string> = {
  Vinyl: "#d6a054",
  CD: "#89b4c4",
  SACD: "#6eb5c0",
  Cassette: "#d98276",
  MiniDisc: "#c49cd8",
  DVD: "#9b89c4",
  "Blu-ray": "#6e8fc4",
  VHS: "#99dd85",
  Digital: "#a39686",
};

/** Collector DNA for CDs, tapes and mixed shelves: media mix, disc counts and edition traits. */
export function computeMediaBreakdown(items: PressingBreakdownItem[]): MediaBreakdown {
  const mediumCounts = new Map<string, number>();
  const unitCounts = new Map<string, { unit: string; count: number }>();
  const configCounts = new Map<string, number>();
  const traitCounts = new Map<string, number>();

  for (const item of items) {
    const medium = releaseMedium(item.formats);
    const pressing = classifyReleasePressing(item);
    let units = pressing.discCount;
    let config = pressing.discConfig;
    if (medium !== VINYL_MEDIUM) {
      units = Math.max(
        1,
        (item.formats ?? [])
          .filter((f) => mediumOfFormat(f.name) === medium)
          .reduce((sum, f) => sum + safeQty(f.qty), 0),
      );
      config = pressing.traits.includes("Box Set")
        ? "Box Set"
        : units >= 4
          ? `4×${medium.unit}+`
          : `${units}×${medium.unit}`;
    }
    mediumCounts.set(medium.type, (mediumCounts.get(medium.type) ?? 0) + 1);
    const tally = unitCounts.get(medium.type) ?? { unit: medium.unit, count: 0 };
    tally.count += units;
    unitCounts.set(medium.type, tally);
    configCounts.set(config, (configCounts.get(config) ?? 0) + 1);
    for (const trait of pressing.traits) {
      traitCounts.set(trait, (traitCounts.get(trait) ?? 0) + 1);
    }
  }

  const pctOf = (count: number) =>
    items.length > 0 ? Math.round((count / items.length) * 1000) / 10 : 0;
  const vinylFirst = ([a, x]: [string, number], [b, y]: [string, number]) =>
    Number(b === VINYL_MEDIUM.type) - Number(a === VINYL_MEDIUM.type) ||
    y - x ||
    (a < b ? -1 : a > b ? 1 : 0);
  const buckets = (counts: Map<string, number>, order = vinylFirst) =>
    Array.from(counts)
      .sort(order)
      .map(([label, count]) => ({ label, count, pct: pctOf(count) }));
  const byCount = ([a, x]: [string, number], [b, y]: [string, number]) =>
    y - x || (a < b ? -1 : a > b ? 1 : 0);

  const byMedium = buckets(mediumCounts);
  return {
    total_releases: items.length,
    units: byMedium.map(({ label }) => {
      const { unit, count } = unitCounts.get(label) ?? { unit: label, count: 0 };
      return `${count} ${count === 1 || unit === "VHS" ? unit : `${unit}s`}`;
    }),
    by_medium: byMedium,
    by_disc_config: buckets(configCounts, byCount),
    by_edition_trait: buckets(traitCounts, byCount),
  };
}
