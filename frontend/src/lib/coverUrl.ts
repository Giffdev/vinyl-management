export type CoverThumbWidth = 160 | 512;

export function withCoverWidth(
  url: string | null | undefined,
  width: CoverThumbWidth,
): string | null {
  if (!url) return null;
  if (!url.includes("/api/covers/")) return url;

  const hashIdx = url.indexOf("#");
  const hash = hashIdx === -1 ? "" : url.slice(hashIdx);
  const noHash = hashIdx === -1 ? url : url.slice(0, hashIdx);
  const qIdx = noHash.indexOf("?");
  const path = qIdx === -1 ? noHash : noHash.slice(0, qIdx);
  const query = qIdx === -1 ? "" : noHash.slice(qIdx + 1);

  if (
    !path.startsWith("/api/covers/") &&
    !/^https?:\/\/[^/]+\/api\/covers\//i.test(path)
  ) {
    return url;
  }
  if (!path.endsWith("/image")) return url;

  const params = new URLSearchParams(query);
  params.set("w", String(width));
  return `${path}?${params.toString()}${hash}`;
}
