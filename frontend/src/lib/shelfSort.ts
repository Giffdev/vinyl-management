import { cleanArtistName } from "./format";

export type ShelfSort<K extends string> = { sortBy: K; sortDir: "asc" | "desc" };

export const ARTIST_SORT_FIELDS = { artist: "Name", last_name: "Last name", count: "Record count" };
export type ArtistGroupSort = ShelfSort<keyof typeof ARTIST_SORT_FIELDS>;

const ALPHABETICAL_FIELDS = new Set(["artist", "artist_last_name", "last_name", "title"]);

export function isAlphabetical(field: string) {
  return ALPHABETICAL_FIELDS.has(field);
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

const LEADING_ARTICLE = /^(?:the|an|a)\s+/i;
// "Nathaniel Rateliff And The Night Sweats", "Tom Petty & The Heartbreakers"
const BACKING_BAND = /\s+(?:&|\+|and|with)\s+(?:the|his|her|their)\s+.*$/i;
// "Dave Matthews Band", "The Jimi Hendrix Experience"
const NAMED_BAND = /\s+(?:band|experience|trio|quartet|quintet)$/i;
// "The Decemberists", "Iron And Wine", "Death Cab For Cutie", "London Symphony Orchestra"
const BAND_NAME =
  /^the\s|\s(?:&|\+|and|for|of|on|in|the|n'|'n')\s|\s(?:orchestra|symphony|philharmonic|ensemble|choir|singers)$/i;
const SURNAME_PARTICLES = new Set(["da", "de", "del", "della", "der", "di", "du", "la", "le", "van", "von"]);
const NAME_SUFFIXES = new Set(["jr", "jr.", "sr", "sr.", "ii", "iii", "iv"]);

function artistKey(name: string): string {
  return cleanArtistName(name).replace(LEADING_ARTICLE, "");
}

function surnameFirst(name: string): string {
  const words = name.split(/\s+/);
  let end = words.length - 1;
  if (end > 1 && NAME_SUFFIXES.has(words[end].toLowerCase())) end -= 1;
  let start = end;
  while (start > 1 && SURNAME_PARTICLES.has(words[start - 1].toLowerCase())) start -= 1;
  if (start === 0) return name;
  return [...words.slice(start), ...words.slice(0, start)].join(" ");
}

// Surname first for people and bands named after one; other band names stay as written.
// MusicBrainz sort names ("Dylan, Bob", "Massive Attack") win over this name-only guess,
// which can't tell a two-word band from a person.
export function lastNameKey(name: string, sortNames?: ArtistSortNames): string {
  const full = cleanArtistName(name).trim();
  const known = sortNames?.get(full.toLowerCase());
  if (known) return known;
  const withoutArticle = full.replace(LEADING_ARTICLE, "");
  const leader = full.replace(BACKING_BAND, "");
  if (leader !== full) return surnameFirst(leader);
  const namedFor = withoutArticle.replace(NAMED_BAND, "");
  if (namedFor !== withoutArticle) return surnameFirst(namedFor);
  if (BAND_NAME.test(full)) return withoutArticle;
  return surnameFirst(full);
}

export type ArtistSortNames = ReadonlyMap<string, string>;

// Keyed by lowercased artist name; "Dylan, Bob" compares as "Dylan Bob" like the guessed keys.
export function toArtistSortNames(names?: Readonly<Record<string, string>> | null): ArtistSortNames {
  return new Map(
    Object.entries(names ?? {}).map(([name, sortName]) => [
      name.toLowerCase(),
      sortName.replace(/,/g, ""),
    ]),
  );
}

function compareArtistNames(
  a: string,
  b: string,
  byLastName = false,
  sortNames?: ArtistSortNames,
): number {
  const byName = alphabet.compare(artistKey(a), artistKey(b));
  return byLastName
    ? alphabet.compare(lastNameKey(a, sortNames), lastNameKey(b, sortNames)) || byName
    : byName;
}

type ArtistGroup = { title: string; key?: string; items: readonly unknown[] };

// A combined shelf ("Hans Zimmer & Benjamin Wallfisch") files under its first credited artist.
function groupLeadArtist(group: ArtistGroup): string {
  return group.key?.includes("|") ? group.key.split("|")[0] : group.title;
}

export function compareArtistGroups(
  a: ArtistGroup,
  b: ArtistGroup,
  sort: ArtistGroupSort,
  sortNames?: ArtistSortNames,
) {
  const dir = sort.sortDir === "asc" ? 1 : -1;
  if (sort.sortBy === "count" && a.items.length !== b.items.length) {
    return (a.items.length - b.items.length) * dir;
  }
  const byLastName =
    sort.sortBy === "last_name"
      ? alphabet.compare(
          lastNameKey(groupLeadArtist(a), sortNames),
          lastNameKey(groupLeadArtist(b), sortNames),
        )
      : 0;
  const name = byLastName || compareArtistNames(a.title, b.title) || a.title.localeCompare(b.title);
  return sort.sortBy === "count" ? name : name * dir;
}

// "A Moon Shaped Pool" files under M and "The Wall" under W, like artist names.
export function compareTitles(a: string, b: string): number {
  const key = (title: string) => title.trim().replace(LEADING_ARTICLE, "");
  return alphabet.compare(key(a), key(b)) || alphabet.compare(a, b);
}

type RecordInfo = { artists: string[]; title: string; release_id: number };

export function compareAlphabetically(
  a: RecordInfo,
  b: RecordInfo,
  field: "artist" | "artist_last_name" | "title",
  sortNames?: ArtistSortNames,
) {
  const artist = compareArtistNames(
    a.artists[0] || "",
    b.artists[0] || "",
    field === "artist_last_name",
    sortNames,
  );
  const title = compareTitles(a.title, b.title);
  return (field === "title" ? title || artist : artist || title) || a.release_id - b.release_id;
}
