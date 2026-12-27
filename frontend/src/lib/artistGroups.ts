import { extractCleanArtists } from "./format";

export interface ArtistGroupItemLike {
  release_id: number;
  artists: string[];
}

export interface ArtistGroupBucketLike<TItem extends ArtistGroupItemLike> {
  key: string;
  title: string;
  items: TItem[];
}

function formatMergedArtistTitle(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

export function mergeIdenticalArtistGroups<
  TItem extends ArtistGroupItemLike,
  TBucket extends ArtistGroupBucketLike<TItem>,
>(buckets: TBucket[]): TBucket[] {
  const groupsBySignature = new Map<string, TBucket[]>();
  const emptyBuckets: TBucket[] = [];

  for (const bucket of buckets) {
    if (bucket.items.length === 0) {
      emptyBuckets.push(bucket);
      continue;
    }
    const signature = Array.from(new Set(bucket.items.map((i) => i.release_id)))
      .sort((a, b) => a - b)
      .join(",");
    const group = groupsBySignature.get(signature);
    if (group) {
      group.push(bucket);
    } else {
      groupsBySignature.set(signature, [bucket]);
    }
  }

  const merged: TBucket[] = [...emptyBuckets];

  for (const group of groupsBySignature.values()) {
    const primary = group[0];
    if (group.length === 1) {
      merged.push(primary);
      continue;
    }

    const nameByLower = new Map<string, string>();
    for (const bucket of group) {
      const lower = bucket.title.toLowerCase();
      if (!nameByLower.has(lower)) {
        nameByLower.set(lower, bucket.title);
      }
    }

    const orderedNames: string[] = [];
    const usedLower = new Set<string>();
    const firstItem = primary.items[0];
    if (firstItem) {
      for (const credited of extractCleanArtists(firstItem.artists)) {
        const lower = credited.toLowerCase();
        const canonical = nameByLower.get(lower);
        if (canonical && !usedLower.has(lower)) {
          orderedNames.push(canonical);
          usedLower.add(lower);
        }
      }
    }

    const remaining = Array.from(nameByLower.entries())
      .filter(([lower]) => !usedLower.has(lower))
      .map(([, name]) => name)
      .sort((a, b) => a.localeCompare(b));
    orderedNames.push(...remaining);

    merged.push({
      ...primary,
      key: orderedNames.map((n) => n.toLowerCase()).join("|"),
      title: formatMergedArtistTitle(orderedNames),
    });
  }

  return merged;
}
