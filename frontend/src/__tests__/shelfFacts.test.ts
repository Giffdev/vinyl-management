import { describe, expect, it } from "vitest";
import { computeShelfFacts, estimateReleaseFootprint } from "../lib/shelfFacts";

const lp = (text: string, qty = "1", descriptions = ["LP"]) => ({
  formats: [{ name: "Vinyl", qty, text, descriptions }],
});

describe("shelf facts", () => {
  it("estimates weight and spine width from discs, jackets, sleeves and boxes", () => {
    const single = estimateReleaseFootprint(lp("Black"), 1, false);
    expect(single.g).toBe(268);
    expect(single.mm).toBeCloseTo(3.95);

    const heavyGatefold = estimateReleaseFootprint(lp("Red, 180g, Gatefold", "2"), 2, false);
    expect(heavyGatefold.g).toBe(608);
    expect(heavyGatefold.mm).toBeCloseTo(8.05);

    const box = estimateReleaseFootprint(lp("200 gram, Trifold", "4"), 4, true);
    expect(box.g).toBe(1678);
    expect(box.mm).toBeCloseTo(29.75);

    const seven = estimateReleaseFootprint(lp("", "1", ['7"', "Single"]), 1, false);
    expect(seven.g).toBe(168);
  });

  it("totals exact counts, media split, top franchises and labels", () => {
    const facts = computeShelfFacts([
      {
        ...lp("Red, 180g, Gatefold, Numbered"),
        series: { name: "Neon Saga", media_type: "anime" },
        labels: [{ name: "Tiny Press (2)", catno: "TP-1" }],
        track_titles: ["One", "Two"],
        num_for_sale: 0,
      },
      {
        ...lp("Black", "2"),
        series: { name: "Neon Saga", media_type: "anime" },
        labels: [{ name: "Tiny Press", catno: "TP-2" }],
        track_titles: ["Three"],
        num_for_sale: 3,
      },
      {
        ...lp("Clear"),
        series: { name: "Pixel Quest", media_type: "game" },
        labels: [{ name: "Big Label", catno: "BL-1" }],
        track_titles: [],
        num_for_sale: null,
      },
      { ...lp("Black"), labels: [] },
    ]);

    expect(facts.records).toBe(4);
    expect(facts.discs).toBe(5);
    expect(facts.colored_pct).toBe(50);
    expect(facts.tracks).toBe(3);
    expect(facts.numbered).toBe(1);
    expect(facts.off_market).toBe(1);
    expect(facts.media_split).toEqual([
      { label: "Anime", count: 2 },
      { label: "Game", count: 1 },
      { label: "Untagged", count: 1 },
    ]);
    expect(facts.top_franchises).toEqual([
      { label: "Neon Saga", count: 2 },
      { label: "Pixel Quest", count: 1 },
    ]);
    expect(facts.top_labels).toEqual([
      { label: "Tiny Press", count: 2 },
      { label: "Big Label", count: 1 },
    ]);
    // 418 + 2×150+118 + 268 + 268 grams; 5.85 + 5.75 + 3.95 + 3.95 mm.
    expect(facts.weight_kg).toBeCloseTo(1.372);
    expect(facts.shelf_width_cm).toBeCloseTo(1.95);
    expect(facts.kallax_cubes).toBeCloseTo(1.95 / 33);
  });

  it("leaves off-market unknown without listing counts and handles an empty shelf", () => {
    expect(computeShelfFacts([lp("Black")]).off_market).toBeNull();
    expect(computeShelfFacts([])).toMatchObject({
      records: 0,
      discs: 0,
      colored_pct: 0,
      shelf_width_cm: 0,
      media_split: [],
      top_labels: [],
    });
  });
});
