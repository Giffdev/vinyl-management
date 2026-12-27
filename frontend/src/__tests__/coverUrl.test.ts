import { describe, expect, it } from "vitest";
import { withCoverWidth } from "../lib/coverUrl";

describe("withCoverWidth", () => {
  it("appends w param to local and absolute /api/covers/{id}/image URLs while preserving query params and hash", () => {
    expect(withCoverWidth("/api/covers/42/image?v=20261227", 512)).toBe(
      "/api/covers/42/image?v=20261227&w=512",
    );
    expect(withCoverWidth("/api/covers/42/image", 160)).toBe("/api/covers/42/image?w=160");
    expect(withCoverWidth("/api/covers/42/image?v=abc&w=512#frag", 160)).toBe(
      "/api/covers/42/image?v=abc&w=160#frag",
    );
  });

  it("leaves non-local, showcase, data, and non-image URLs untouched", () => {
    const discogs = "https://i.discogs.com/abc/h:600/w:600/cover.jpeg";
    expect(withCoverWidth(discogs, 512)).toBe(discogs);
    expect(withCoverWidth("covers/42.jpg", 160)).toBe("covers/42.jpg");
    expect(withCoverWidth("data:image/png;base64,AAAA", 160)).toBe("data:image/png;base64,AAAA");
    expect(withCoverWidth("/api/covers/42/palette", 160)).toBe("/api/covers/42/palette");
    expect(withCoverWidth("/other/api/covers/42/image", 160)).toBe(
      "/other/api/covers/42/image",
    );
    expect(withCoverWidth(null, 512)).toBeNull();
    expect(withCoverWidth(undefined, 160)).toBeNull();
  });
});
