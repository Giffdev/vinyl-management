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
