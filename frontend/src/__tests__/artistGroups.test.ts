import { describe, expect, it } from "vitest";
import { mergeIdenticalArtistGroups } from "../lib/artistGroups";

interface TestItem {
  release_id: number;
  artists: string[];
  title: string;
}

interface TestBucket {
  key: string;
  title: string;
  items: TestItem[];
  totalValue: number;
  totalPaid: number;
  pricedCount: number;
  mediaType?: string;
}

describe("mergeIdenticalArtistGroups", () => {
  it("merges identical 2-artist buckets using credited order on the first release", () => {
    const releases: TestItem[] = [
      { release_id: 101, artists: ["Go Shiina (2)", "Yuki Kajiura"], title: "Vol. 1" },
      { release_id: 102, artists: ["Yuki Kajiura", "Go Shiina"], title: "Vol. 2" },
      { release_id: 103, artists: ["Go Shiina", "Yuki Kajiura"], title: "Vol. 3" },
      { release_id: 104, artists: ["Go Shiina", "Yuki Kajiura"], title: "Vol. 4" },
    ];

    const buckets: TestBucket[] = [
      {
        key: "yuki kajiura",
        title: "Yuki Kajiura",
        items: releases,
        totalValue: 400,
        totalPaid: 280,
        pricedCount: 4,
      },
      {
        key: "go shiina",
        title: "Go Shiina",
        items: releases,
        totalValue: 400,
        totalPaid: 280,
        pricedCount: 4,
      },
    ];

    const merged = mergeIdenticalArtistGroups(buckets);
    expect(merged).toHaveLength(1);
    expect(merged[0].title).toBe("Go Shiina & Yuki Kajiura");
    expect(merged[0].key).toBe("go shiina|yuki kajiura");
    expect(merged[0].items).toHaveLength(4);
    expect(merged[0].totalValue).toBe(400);
    expect(merged[0].totalPaid).toBe(280);
    expect(merged[0].pricedCount).toBe(4);
  });

  it("merges identical 4-artist buckets without Oxford comma", () => {
    const r1: TestItem = {
      release_id: 201,
      artists: [
        "Tadayoshi Makino",
        "Akihiko Narita",
        "Yuko Komiyama",
        "Zhenlan Kang",
      ],
      title: "OST Box 1",
    };
    const r2: TestItem = {
      release_id: 202,
      artists: [
        "Tadayoshi Makino",
        "Akihiko Narita",
        "Yuko Komiyama",
        "Zhenlan Kang",
      ],
      title: "OST Box 2",
    };

    const buckets: TestBucket[] = [
      { key: "zhenlan kang", title: "Zhenlan Kang", items: [r2, r1], totalValue: 200, totalPaid: 150, pricedCount: 2 },
      { key: "yuko komiyama", title: "Yuko Komiyama", items: [r1, r2], totalValue: 200, totalPaid: 150, pricedCount: 2 },
      { key: "akihiko narita", title: "Akihiko Narita", items: [r1, r2], totalValue: 200, totalPaid: 150, pricedCount: 2 },
      { key: "tadayoshi makino", title: "Tadayoshi Makino", items: [r1, r2], totalValue: 200, totalPaid: 150, pricedCount: 2 },
    ];

    const merged = mergeIdenticalArtistGroups(buckets);
    expect(merged).toHaveLength(1);
    expect(merged[0].title).toBe(
      "Tadayoshi Makino, Akihiko Narita, Yuko Komiyama & Zhenlan Kang",
    );
    expect(merged[0].key).toBe(
      "tadayoshi makino|akihiko narita|yuko komiyama|zhenlan kang",
    );
    expect(merged[0].items).toHaveLength(2);
    expect(merged[0].totalValue).toBe(200);
    expect(merged[0].totalPaid).toBe(150);
    expect(merged[0].pricedCount).toBe(2);
  });

  it("keeps partially overlapping artist buckets separate", () => {
    const shared: TestItem = {
      release_id: 301,
      artists: ["Lena Raine", "Trevor Alan Gomes"],
      title: "Celeste Piano",
    };
    const solo1: TestItem = { release_id: 302, artists: ["Lena Raine"], title: "Celeste" };
    const solo2: TestItem = { release_id: 303, artists: ["Lena Raine"], title: "Farewell" };
    const solo3: TestItem = { release_id: 304, artists: ["Lena Raine"], title: "B-Sides" };

    const buckets: TestBucket[] = [
      {
        key: "lena raine",
        title: "Lena Raine",
        items: [shared, solo1, solo2, solo3],
        totalValue: 180,
        totalPaid: 120,
        pricedCount: 4,
      },
      {
        key: "trevor alan gomes",
        title: "Trevor Alan Gomes",
        items: [shared],
        totalValue: 45,
        totalPaid: 30,
        pricedCount: 1,
      },
    ];

    const merged = mergeIdenticalArtistGroups(buckets);
    expect(merged).toHaveLength(2);
    expect(merged.map((b) => b.title)).toEqual(["Lena Raine", "Trevor Alan Gomes"]);
  });

  it("collapses singleton multi-artist collaborations into one bucket", () => {
    const collab: TestItem = {
      release_id: 401,
      artists: ["Rozen", "Reven"],
      title: "Sins of Hyrule",
    };

    const buckets: TestBucket[] = [
      { key: "reven", title: "Reven", items: [collab], totalValue: 75, totalPaid: 50, pricedCount: 1 },
      { key: "rozen", title: "Rozen", items: [collab], totalValue: 75, totalPaid: 50, pricedCount: 1 },
    ];

    const merged = mergeIdenticalArtistGroups(buckets);
    expect(merged).toHaveLength(1);
    expect(merged[0].title).toBe("Rozen & Reven");
    expect(merged[0].key).toBe("rozen|reven");
    expect(merged[0].items).toHaveLength(1);
  });

  it("preserves aggregate numeric properties and mediaType from the first bucket without double-counting", () => {
    const r1: TestItem = { release_id: 501, artists: ["choro club", "Takeshi Senoo"], title: "Aria 1" };
    const r2: TestItem = { release_id: 502, artists: ["choro club", "Takeshi Senoo"], title: "Aria 2" };

    const buckets: TestBucket[] = [
      {
        key: "choro club",
        title: "choro club",
        items: [r1, r2],
        totalValue: 130.5,
        totalPaid: 95.25,
        pricedCount: 2,
        mediaType: "anime",
      },
      {
        key: "takeshi senoo",
        title: "Takeshi Senoo",
        items: [r2, r1],
        totalValue: 130.5,
        totalPaid: 95.25,
        pricedCount: 2,
        mediaType: "other",
      },
    ];

    const merged = mergeIdenticalArtistGroups(buckets);
    expect(merged).toHaveLength(1);
    expect(merged[0].totalValue).toBe(130.5);
    expect(merged[0].totalPaid).toBe(95.25);
    expect(merged[0].pricedCount).toBe(2);
    expect(merged[0].mediaType).toBe("anime");
  });

  it("falls back to alphabetical order for names not credited on the first item and deduplicates release IDs", () => {
    const r1: TestItem = { release_id: 601, artists: ["Main Composer"], title: "Part 1" };
    const r2: TestItem = { release_id: 602, artists: ["Zed", "Amy"], title: "Part 2" };

    const buckets: TestBucket[] = [
      {
        key: "zed",
        title: "Zed",
        items: [r1, r1, r2],
        totalValue: 100,
        totalPaid: 80,
        pricedCount: 2,
      },
      {
        key: "amy",
        title: "Amy",
        items: [r2, r1],
        totalValue: 100,
        totalPaid: 80,
        pricedCount: 2,
      },
      {
        key: "main composer",
        title: "Main Composer",
        items: [r1, r2],
        totalValue: 100,
        totalPaid: 80,
        pricedCount: 2,
      },
    ];

    const merged = mergeIdenticalArtistGroups(buckets);
    expect(merged).toHaveLength(1);
    expect(merged[0].title).toBe("Main Composer, Amy & Zed");
    expect(merged[0].key).toBe("main composer|amy|zed");
  });
});
