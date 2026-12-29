import { describe, expect, it } from "vitest";
import { dnaMediaScopes, filterByMediaScope, resolveDnaMediaScope } from "../lib/media";
import { computeMediaBreakdown, computePressingBreakdown } from "../lib/pressingBreakdown";

describe("computePressingBreakdown", () => {
  it("handles empty collections", () => {
    expect(computePressingBreakdown([])).toEqual({
      total_discs: 0,
      colored_count: 0,
      standard_black_count: 0,
      by_finish: [],
      by_disc_config: [],
      by_edition_trait: [],
    });
  });

  it("groups inferred and overridden glow pressings separately from ordinary colored and black LPs", () => {
    const format = { name: "Vinyl", qty: "1", text: "Glow In The Dark", descriptions: ["LP"] };
    const result = computePressingBreakdown([
      { formats: [format] },
      { formats: [{ ...format, text: null, descriptions: ["LP", "GITD"] }] },
      {
        formats: [{ ...format, text: "Black" }],
        pressing_override: {
          release_id: 3,
          packaging: null,
          updated_at: "",
          discs: [{ label: "", finish: "glow", base: "#c96288", secondary: "#f0aac2" }],
        },
      },
      { formats: [{ ...format, text: "Day Glow Orange" }] },
    ]);
    expect(result.colored_count).toBe(4);
    expect(result.by_finish).toEqual([
      { label: "Glow in the Dark", count: 3, pct: 75 },
      { label: "Solid Colored", count: 1, pct: 25 },
    ]);
  });

  it("classifies multi-disc priority and overrides", () => {
    const result = computePressingBreakdown([
      {
        formats: [
          { name: "Vinyl", qty: "1", text: "Black", descriptions: ["LP"] },
          { name: "Vinyl", qty: "1", text: "Blue Liquid-Filled", descriptions: ["LP"] },
        ],
      },
      {
        formats: [
          { name: "Vinyl", qty: "1", text: "", descriptions: ["LP", "Picture Disc"] },
        ],
      },
      {
        formats: [
          { name: "Vinyl", qty: "1", text: "Clear with Red Splatter", descriptions: ["LP"] },
        ],
      },
      {
        formats: [
          { name: "Vinyl", qty: "1", text: "Purple Galaxy Swirl", descriptions: ["LP"] },
        ],
      },
      {
        formats: [
          { name: "Vinyl", qty: "1", text: "Coke Bottle Clear", descriptions: ["LP"] },
        ],
      },
      {
        formats: [
          { name: "Vinyl", qty: "1", text: "180g Gold", descriptions: ["LP"] },
        ],
      },
      {
        formats: [
          { name: "Vinyl", qty: "1", text: "180g Limited Edition Gatefold", descriptions: ["LP"] },
        ],
      },
      {
        formats: [
          { name: "Vinyl", qty: "1", text: "Black", descriptions: ["LP"] },
        ],
        pressing_override: {
          release_id: 99,
          packaging: "2lp",
          updated_at: "",
          discs: [
            { label: "Black", finish: "black", base: "#151619", secondary: "#151619" },
            { label: "Smoke", finish: "smoke", base: "#555555", secondary: "#222222" },
          ],
        },
      },
    ]);

    expect(result.total_discs).toBe(10);
    expect(result.colored_count).toBe(7);
    expect(result.standard_black_count).toBe(1);
    expect(result.by_finish).toEqual([
      { label: "Liquid-Filled", count: 1, pct: 12.5 },
      { label: "Picture Disc", count: 1, pct: 12.5 },
      { label: "Splatter", count: 1, pct: 12.5 },
      { label: "Marble / Swirl / Galaxy", count: 1, pct: 12.5 },
      { label: "Translucent / Clear", count: 2, pct: 25 },
      { label: "Solid Colored", count: 1, pct: 12.5 },
      { label: "Classic Black", count: 1, pct: 12.5 },
    ]);
  });

  it("classifies all 6 disc configs and all 9 collector traits without price keys", () => {
    const result = computePressingBreakdown([
      {
        formats: [
          {
            name: "Box Set",
            qty: "1",
            text: "Limited Edition 180g Gatefold Box Set",
            descriptions: ["LP", "Deluxe Edition", "Numbered", "Remastered", "Reissue"],
          },
        ],
      },
      {
        formats: [
          { name: "Vinyl", qty: "4", text: "45 RPM", descriptions: ["LP"] },
        ],
      },
      {
        formats: [
          { name: "Vinyl", qty: "3", text: "", descriptions: ["LP"] },
        ],
        edition: { edition_number: "0042", edition_total: 1000 },
      },
      {
        formats: [
          { name: "Vinyl", qty: "2", text: "Etched", descriptions: ["LP"] },
        ],
      },
      {
        formats: [
          { name: "Vinyl", qty: "1", text: "", descriptions: ["LP"] },
        ],
      },
      {
        formats: [
          { name: "Vinyl", qty: "1", text: "", descriptions: ['7"', "Single"] },
        ],
      },
    ]);

    expect(result.by_disc_config.map((b) => [b.label, b.count])).toEqual([
      ["Box Set", 1],
      ["4×LP+", 1],
      ["3×LP", 1],
      ["2×LP", 1],
      ["1×LP", 1],
      ['7" / 10"', 1],
    ]);

    const traits = new Map(result.by_edition_trait.map((t) => [t.label, t.count]));
    expect(traits.get("Limited Edition")).toBe(1);
    expect(traits.get("Numbered")).toBe(2);
    expect(traits.get("Box Set")).toBe(1);
    expect(traits.get("Deluxe / Special")).toBe(1);
    expect(traits.get("180g Heavyweight")).toBe(1);
    expect(traits.get("Gatefold")).toBe(1);
    expect(traits.get("45 RPM")).toBe(1);
    expect(traits.get("Remastered / Etched")).toBe(2);
    expect(traits.get("Reissue / Repress")).toBe(1);

    const raw = JSON.stringify(result);
    expect(raw).not.toContain("spend_usd");
    expect(raw).not.toContain("value_usd");
  });
});

describe("Collector DNA media scopes", () => {
  const lp = { formats: [{ name: "Vinyl", qty: "2", text: "Red", descriptions: ["LP"] }] };
  const cd = {
    formats: [{ name: "CD", qty: "2", text: "Jewel Case", descriptions: ["Album", "Limited Edition"] }],
  };
  const tapeBox = {
    formats: [{ name: "Cassette", qty: "5", text: "", descriptions: ["Box Set", "Reissue"] }],
  };
  const lpWithCd = {
    formats: [
      { name: "Vinyl", qty: "1", text: "", descriptions: ["LP"] },
      { name: "CD", qty: "1", text: "", descriptions: ["Album"] },
    ],
  };

  it("offers each medium present, vinyl first, plus All only when media are mixed", () => {
    expect(dnaMediaScopes([])).toEqual([]);
    expect(dnaMediaScopes([lp, lpWithCd])).toEqual(["Vinyl"]);
    expect(dnaMediaScopes([cd])).toEqual(["CD"]);
    expect(dnaMediaScopes([cd, tapeBox, cd, lp])).toEqual(["Vinyl", "CD", "Cassette", "All"]);

    const scopes = dnaMediaScopes([cd, lp]);
    expect(resolveDnaMediaScope(scopes, null)).toBe("Vinyl");
    expect(resolveDnaMediaScope(scopes, "CD")).toBe("CD");
    expect(resolveDnaMediaScope(scopes, "Cassette")).toBe("Vinyl");
    expect(resolveDnaMediaScope(["CD"], null)).toBe("CD");
    expect(resolveDnaMediaScope([], null)).toBe("Vinyl");

    const all = [lp, cd, lpWithCd, tapeBox];
    expect(filterByMediaScope(all, "Vinyl")).toEqual([lp, lpWithCd]);
    expect(filterByMediaScope(all, "CD")).toEqual([cd]);
    expect(filterByMediaScope(all, "All")).toEqual(all);
  });

  it("breaks down CDs, tapes and mixed shelves by medium, disc count and traits", () => {
    const result = computeMediaBreakdown([cd, cd, tapeBox, lp]);
    expect(result.total_releases).toBe(4);
    expect(result.units).toEqual(["2 LPs", "4 CDs", "5 Cassettes"]);
    expect(result.by_medium).toEqual([
      { label: "Vinyl", count: 1, pct: 25 },
      { label: "CD", count: 2, pct: 50 },
      { label: "Cassette", count: 1, pct: 25 },
    ]);
    expect(result.by_disc_config).toEqual([
      { label: "2×CD", count: 2, pct: 50 },
      { label: "2×LP", count: 1, pct: 25 },
      { label: "Box Set", count: 1, pct: 25 },
    ]);
    expect(result.by_edition_trait).toEqual([
      { label: "Limited Edition", count: 2, pct: 50 },
      { label: "Box Set", count: 1, pct: 25 },
      { label: "Reissue / Repress", count: 1, pct: 25 },
    ]);

    expect(computeMediaBreakdown([])).toEqual({
      total_releases: 0,
      units: [],
      by_medium: [],
      by_disc_config: [],
      by_edition_trait: [],
    });
  });
});
