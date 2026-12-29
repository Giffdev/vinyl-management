import type { FormatInfo } from "../types";

export interface Medium {
  /** Media filter label and the medium's display name: "Vinyl", "CD", "Digital", … */
  type: string;
  /** What one item is called in counts: "LP", "CD", "File", … */
  unit: string;
  /** Full name for a single item: "Compact Disc", "Cassette", "Digital", … */
  name: string;
  optical: boolean;
}

const medium = (type: string, unit: string, name: string, optical = false): Medium => ({
  type,
  unit,
  name,
  optical,
});

export const VINYL_MEDIUM = medium("Vinyl", "LP", "Vinyl");

// Discogs format names, shared by the Media filter and the pressing renderer.
// The backend mirror lives in backend/app/services/media.py.
const MEDIA_BY_FORMAT_NAME: Array<[RegExp, Medium]> = [
  [/^(vinyl|lathe cut|flexi-disc)$/i, VINYL_MEDIUM],
  [/^(cd|cdr|cdv|hybrid)$/i, medium("CD", "CD", "Compact Disc", true)],
  [/^sacd$/i, medium("SACD", "SACD", "Super Audio CD", true)],
  [/^(dvd|dvdr|hd dvd)$/i, medium("DVD", "DVD", "DVD", true)],
  [/^blu-?ray(-r)?$/i, medium("Blu-ray", "Blu-ray", "Blu-ray", true)],
  [/^minidisc$/i, medium("MiniDisc", "MiniDisc", "MiniDisc", true)],
  [/^(cassette|microcassette)$/i, medium("Cassette", "Cassette", "Cassette")],
  [/^vhs$/i, medium("VHS", "VHS", "VHS")],
  [/^file$/i, medium("Digital", "File", "Digital")],
];

/** The medium a Discogs format name stands for, or null when it isn't listed. */
export function mediumOfFormat(name: string | null | undefined): Medium | null {
  const trimmed = (name || "").trim();
  return MEDIA_BY_FORMAT_NAME.find(([re]) => re.test(trimmed))?.[1] ?? null;
}

/** Vinyl entries, including unnamed ones and names like "LP" or '12"'. */
export function isVinylFormat(f: FormatInfo): boolean {
  return !f.name || /vinyl|lp|12"|10"|7"/i.test(f.name) || mediumOfFormat(f.name) === VINYL_MEDIUM;
}

/** A release with no vinyl and a recognized other medium, like a CD-only album. */
export function isNonVinylRelease(formats: FormatInfo[] | null | undefined): boolean {
  const list = formats ?? [];
  return !list.some(isVinylFormat) && list.some((f) => mediumOfFormat(f.name) !== null);
}

/** The medium a release is counted under: vinyl, or the first other medium of a vinyl-free release. */
export function releaseMedium(formats: FormatInfo[] | null | undefined): Medium {
  const list = formats ?? [];
  if (list.some(isVinylFormat)) return VINYL_MEDIUM;
  return list.map((f) => mediumOfFormat(f.name)).find((m) => m !== null) ?? VINYL_MEDIUM;
}

/** "3 LPs", "1 CD", "2 Cassettes": the units of each medium on a shelf, vinyl first. */
export function mediaUnitCounts(items: Array<{ formats: FormatInfo[]; disc_count: number }>): string[] {
  const counts = new Map<Medium, number>();
  for (const item of items) {
    const m = releaseMedium(item.formats);
    counts.set(m, (counts.get(m) ?? 0) + Math.max(1, item.disc_count || 0));
  }
  return Array.from(counts)
    .sort(([a, x], [b, y]) => Number(b === VINYL_MEDIUM) - Number(a === VINYL_MEDIUM) || y - x)
    .map(([m, n]) => `${n} ${n === 1 || m.unit === "VHS" ? m.unit : `${m.unit}s`}`);
}

export const ALL_MEDIA = "All";

/** Collector DNA media choices: each medium present, vinyl first, then "All" when there are several. */
export function dnaMediaScopes(items: Array<{ formats: FormatInfo[] }>): string[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const type = releaseMedium(item.formats).type;
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const vinyl = VINYL_MEDIUM.type;
  const types = Array.from(counts)
    .sort(([a, x], [b, y]) => Number(b === vinyl) - Number(a === vinyl) || y - x)
    .map(([type]) => type);
  return types.length > 1 ? [...types, ALL_MEDIA] : types;
}

/** The chosen DNA media while it is still present, else vinyl or the only medium there is. */
export function resolveDnaMediaScope(scopes: string[], chosen: string | null): string {
  if (chosen && scopes.includes(chosen)) return chosen;
  return scopes[0] ?? VINYL_MEDIUM.type;
}

export function filterByMediaScope<T extends { formats: FormatInfo[] }>(items: T[], scope: string): T[] {
  if (scope === ALL_MEDIA) return items;
  return items.filter((item) => releaseMedium(item.formats).type === scope);
}
