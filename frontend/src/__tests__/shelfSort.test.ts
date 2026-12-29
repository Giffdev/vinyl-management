import { describe, expect, it } from "vitest";
import {
  compareAlphabetically,
  compareArtistGroups,
  compareTitles,
  lastNameKey,
  toArtistSortNames,
} from "../lib/shelfSort";

describe("lastNameKey", () => {
  it.each([
    ["Tess Lowell", "Lowell Tess"],
    ["Theo Marsh (4)", "Marsh Theo"],
    ["Rosa Del Mar", "Del Mar Rosa"],
    ["Eli Grant Jr.", "Grant Jr. Eli"],
    ["Dax Mercer Band", "Mercer Dax"],
    ["The Cal Rourke Experience", "Rourke Cal"],
    ["Mira Vale And The Night Owls", "Vale Mira"],
    ["The Paper Lanterns", "Paper Lanterns"],
    ["Moss And Cedar", "Moss And Cedar"],
    ["Juniper & Ash", "Juniper & Ash"],
    ["Harbor City Symphony Orchestra", "Harbor City Symphony Orchestra"],
    ["Northbound", "Northbound"],
  ])("files %s under %s", (name, key) => {
    expect(lastNameKey(name)).toBe(key);
  });

  it("files a combined artist shelf under its first credited artist", () => {
    const groups = [
      { title: "Oskar Young & Lena Brook", key: "oskar young|lena brook", items: [] },
      { title: "Nell Parker", key: "nell parker", items: [] },
    ];
    const sorted = groups.sort((a, b) =>
      compareArtistGroups(a, b, { sortBy: "last_name", sortDir: "asc" }),
    );
    expect(sorted.map((g) => g.title)).toEqual(["Nell Parker", "Oskar Young & Lena Brook"]);
  });

  it("uses MusicBrainz sort names so bands keep their name and people sort by surname", () => {
    const sortNames = toArtistSortNames({
      "Velvet Harbor": "Velvet Harbor",
      "Tess Lowell": "Lowell, Tess",
      "Oskar Young": "Young, Oskar",
    });
    expect(lastNameKey("Velvet Harbor", sortNames)).toBe("Velvet Harbor");
    expect(lastNameKey("Velvet Harbor")).toBe("Harbor Velvet");

    const groups = ["Velvet Harbor", "Tess Lowell", "Elin Marsh"].map((title) => ({
      title,
      key: title.toLowerCase(),
      items: [],
    }));
    groups.push({ title: "Oskar Young & Lena Brook", key: "oskar young|lena brook", items: [] });
    const sorted = groups.sort((a, b) =>
      compareArtistGroups(a, b, { sortBy: "last_name", sortDir: "asc" }, sortNames),
    );
    // Elin Marsh isn't on MusicBrainz, so she keeps the name-only guess.
    expect(sorted.map((g) => g.title)).toEqual([
      "Tess Lowell",
      "Elin Marsh",
      "Velvet Harbor",
      "Oskar Young & Lena Brook",
    ]);

    const records = [
      { artists: ["Velvet Harbor"], title: "Quiet Machines", release_id: 1 },
      { artists: ["Tess Lowell"], title: "Field Notes", release_id: 2 },
    ];
    expect(
      records
        .sort((a, b) => compareAlphabetically(a, b, "artist_last_name", sortNames))
        .map((r) => r.artists[0]),
    ).toEqual(["Tess Lowell", "Velvet Harbor"]);
  });
});

describe("compareTitles", () => {
  it("ignores a leading A, An or The when sorting album titles", () => {
    const titles = ["The Willow Room", "Glass Tide", "A Night Orchard", "Open Water", "An Autumn Map", "Amber Coast"];
    expect([...titles].sort(compareTitles)).toEqual([
      "Amber Coast",
      "An Autumn Map",
      "Glass Tide",
      "A Night Orchard",
      "Open Water",
      "The Willow Room",
    ]);
  });

  it("keeps a title that is only an article, and sorts title shelves the same way", () => {
    expect(compareTitles("The", "Tidewater")).toBeLessThan(0);
    const records = [
      { artists: ["Northbound"], title: "A Night Orchard", release_id: 1 },
      { artists: ["Northbound"], title: "Harbor Lights", release_id: 2 },
    ];
    expect(records.sort((a, b) => compareAlphabetically(a, b, "title")).map((r) => r.title)).toEqual([
      "Harbor Lights",
      "A Night Orchard",
    ]);
  });
});
