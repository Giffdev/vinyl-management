import { cleanArtistName } from "./format";

export type ShelfSort<K extends string> = { sortBy: K; sortDir: "asc" | "desc" };

export const ARTIST_SORT_FIELDS = { artist: "Name", count: "Record count" };
export type ArtistGroupSort = ShelfSort<keyof typeof ARTIST_SORT_FIELDS>;

export function isAlphabetical(field: string) {
  return field === "artist" || field === "title";
}

export function readShelfSort<K extends string>(
  key: string,
  fields: Record<K, string>,
  defaultField: NoInfer<K>,
): ShelfSort<K> {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) {
      const { sortBy, sortDir } = JSON.parse(raw);
      if (
        typeof sortBy === "string" &&
        Object.prototype.hasOwnProperty.call(fields, sortBy) &&
        (sortDir === "asc" || sortDir === "desc")
      ) {
        return { sortBy: sortBy as K, sortDir };
      }
    }
  } catch {
    // Storage may be restricted or contain an unreadable preference.
  }
  return { sortBy: defaultField, sortDir: isAlphabetical(defaultField) ? "asc" : "desc" };
}

const alphabet = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

function artistKey(name: string): string {
  return cleanArtistName(name).replace(/^(?:the|an|a)\s+/i, "");
}

function compareArtistNames(a: string, b: string): number {
  return alphabet.compare(artistKey(a), artistKey(b));
}

type ArtistGroup = { title: string; items: readonly unknown[] };

export function compareArtistGroups(a: ArtistGroup, b: ArtistGroup, sort: ArtistGroupSort) {
  const dir = sort.sortDir === "asc" ? 1 : -1;
  if (sort.sortBy === "count" && a.items.length !== b.items.length) {
    return (a.items.length - b.items.length) * dir;
  }
  const name = compareArtistNames(a.title, b.title) || a.title.localeCompare(b.title);
  return sort.sortBy === "count" ? name : name * dir;
}

type RecordInfo = { artists: string[]; title: string; release_id: number };

export function compareAlphabetically(a: RecordInfo, b: RecordInfo, field: "artist" | "title") {
  const artist = compareArtistNames(a.artists[0] || "", b.artists[0] || "");
  const title = alphabet.compare(a.title, b.title);
  return (field === "artist" ? artist || title : title || artist) || a.release_id - b.release_id;
}
