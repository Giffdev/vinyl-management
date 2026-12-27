import { beforeEach, describe, expect, it } from "vitest";
import {
  CRATE_PREFS_STORAGE_KEY,
  DEFAULT_CRATE_PREFS,
  loadCratePrefs,
  resetCratePrefs,
  sampleCrateEntries,
  saveCratePrefs,
} from "../lib/cratePrefs";

interface MockEntry {
  id: string;
  item: { release_id: number };
  bucket: string;
}

function makeEntry(releaseId: number, discIdx: number, bucket: string): MockEntry {
  return {
    id: `${releaseId}-${discIdx}`,
    item: { release_id: releaseId },
    bucket,
  };
}

describe("cratePrefs", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("returns defaults when storage is empty and round-trips saved values", () => {
    expect(DEFAULT_CRATE_PREFS.backdropBrightness).toBe(100);
    expect(loadCratePrefs()).toEqual(DEFAULT_CRATE_PREFS);

    const custom = {
      explosionPower: 2.2,
      throwThreshold: 650,
      bounciness: 0.45,
      backdropBrightness: 90,
      linkContrast: 1.6,
      maxVisibleDiscs: 450,
    };
    saveCratePrefs(custom);
    expect(loadCratePrefs()).toEqual(custom);

    resetCratePrefs();
    expect(window.localStorage.getItem(CRATE_PREFS_STORAGE_KEY)).toBeNull();
    expect(loadCratePrefs()).toEqual(DEFAULT_CRATE_PREFS);
  });

  it("clamps out-of-range values and falls back safely on corrupt JSON", () => {
    window.localStorage.setItem(
      CRATE_PREFS_STORAGE_KEY,
      JSON.stringify({
        explosionPower: 99,
        throwThreshold: 10,
        bounciness: -2,
        backdropBrightness: 140,
        linkContrast: 0.01,
        maxVisibleDiscs: 5000,
      }),
    );
    expect(loadCratePrefs()).toEqual({
      explosionPower: 4.0,
      throwThreshold: 250,
      bounciness: 0.15,
      backdropBrightness: 100,
      linkContrast: 0.5,
      maxVisibleDiscs: 1000,
    });

    window.localStorage.setItem(CRATE_PREFS_STORAGE_KEY, "{not valid json");
    expect(loadCratePrefs()).toEqual(DEFAULT_CRATE_PREFS);

    window.localStorage.setItem(
      CRATE_PREFS_STORAGE_KEY,
      JSON.stringify({
        explosionPower: "bad",
        throwThreshold: null,
        maxVisibleDiscs: 12,
      }),
    );
    expect(loadCratePrefs()).toEqual({
      ...DEFAULT_CRATE_PREFS,
      maxVisibleDiscs: 50,
    });
  });

  it("returns entries untouched when count is within maxVisible", () => {
    const entries = [
      makeEntry(1, 0, "Splatter"),
      makeEntry(2, 0, "Classic Black"),
      makeEntry(2, 1, "Classic Black"),
    ];
    const sampled = sampleCrateEntries(entries, 10, 0);
    expect(sampled).toBe(entries);
  });

  it("prioritizes rare finishes on seed 0, preserves complete multi-LP sibling sets, and changes on shuffle seed", () => {
    const entries: MockEntry[] = [];
    // 10 rare 2-LP releases (20 discs)
    for (let r = 1; r <= 5; r++) {
      entries.push(makeEntry(r, 0, "Liquid-Filled"), makeEntry(r, 1, "Liquid-Filled"));
    }
    for (let r = 6; r <= 10; r++) {
      entries.push(makeEntry(r, 0, "Picture Disc"), makeEntry(r, 1, "Picture Disc"));
    }
    // 40 solid colored 3-LP releases (120 discs)
    for (let r = 11; r <= 50; r++) {
      entries.push(
        makeEntry(r, 0, "Solid Colored"),
        makeEntry(r, 1, "Solid Colored"),
        makeEntry(r, 2, "Solid Colored"),
      );
    }
    // 40 classic black 2-LP releases (80 discs)
    for (let r = 51; r <= 90; r++) {
      entries.push(makeEntry(r, 0, "Classic Black"), makeEntry(r, 1, "Classic Black"));
    }

    const totalByRelease = new Map<number, number>();
    for (const e of entries) {
      totalByRelease.set(e.item.release_id, (totalByRelease.get(e.item.release_id) ?? 0) + 1);
    }

    const initialScoop = sampleCrateEntries(entries, 50, 0);
    expect(initialScoop.length).toBeLessThanOrEqual(50);
    expect(initialScoop.length).toBeGreaterThanOrEqual(45);

    // Every Liquid-Filled and Picture Disc should appear in seed 0 scoop
    expect(initialScoop.filter((e) => e.bucket === "Liquid-Filled")).toHaveLength(10);
    expect(initialScoop.filter((e) => e.bucket === "Picture Disc")).toHaveLength(10);

    // Both Solid Colored and Classic Black should be represented in remaining budget
    expect(initialScoop.some((e) => e.bucket === "Solid Colored")).toBe(true);
    expect(initialScoop.some((e) => e.bucket === "Classic Black")).toBe(true);

    // Every included multi-LP release must be completely intact
    const scoopByRelease = new Map<number, number>();
    for (const e of initialScoop) {
      scoopByRelease.set(e.item.release_id, (scoopByRelease.get(e.item.release_id) ?? 0) + 1);
    }
    for (const [rid, count] of scoopByRelease.entries()) {
      expect(count).toBe(totalByRelease.get(rid));
    }

    // Shuffle seed produces a distinct scoop order/subset while still keeping siblings intact
    const shuffledA = sampleCrateEntries(entries, 50, 1);
    const shuffledB = sampleCrateEntries(entries, 50, 2);
    expect(shuffledA.map((e) => e.id).join(",")).not.toBe(initialScoop.map((e) => e.id).join(","));
    expect(shuffledB.map((e) => e.id).join(",")).not.toBe(shuffledA.map((e) => e.id).join(","));
    expect(shuffledA).toEqual(sampleCrateEntries(entries, 50, 1));

    const shuffledCounts = new Map<number, number>();
    for (const e of shuffledA) {
      shuffledCounts.set(e.item.release_id, (shuffledCounts.get(e.item.release_id) ?? 0) + 1);
    }
    for (const [rid, count] of shuffledCounts.entries()) {
      expect(count).toBe(totalByRelease.get(rid));
    }
  });

  it("cleanly slices when a single multi-LP release exceeds maxVisible", () => {
    const giantBox = Array.from({ length: 12 }, (_, i) => makeEntry(999, i, "Solid Colored"));
    const sampled = sampleCrateEntries(giantBox, 5, 0);
    expect(sampled).toHaveLength(5);
    expect(sampled.map((e) => e.id)).toEqual(["999-0", "999-1", "999-2", "999-3", "999-4"]);
  });
});
