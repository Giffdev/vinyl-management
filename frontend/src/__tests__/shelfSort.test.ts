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
    ["Bob Dylan", "Dylan Bob"],
    ["John Williams (4)", "Williams John"],
    ["Lana Del Rey", "Del Rey Lana"],
    ["Sammy Davis Jr.", "Davis Jr. Sammy"],
    ["Dave Matthews Band", "Matthews Dave"],
    ["The Jimi Hendrix Experience", "Hendrix Jimi"],
    ["Nathaniel Rateliff And The Night Sweats", "Rateliff Nathaniel"],
    ["The Decemberists", "Decemberists"],
    ["Iron And Wine", "Iron And Wine"],
    ["Belle & Sebastian", "Belle & Sebastian"],
    ["London Symphony Orchestra", "London Symphony Orchestra"],
    ["Radiohead", "Radiohead"],
  ])("files %s under %s", (name, key) => {
    expect(lastNameKey(name)).toBe(key);
  });

  it("files a combined artist shelf under its first credited artist", () => {
    const groups = [
      { title: "Hans Zimmer & Benjamin Wallfisch", key: "hans zimmer|benjamin wallfisch", items: [] },
      { title: "Thomas Newman", key: "thomas newman", items: [] },
    ];
    const sorted = groups.sort((a, b) =>
      compareArtistGroups(a, b, { sortBy: "last_name", sortDir: "asc" }),
    );
    expect(sorted.map((g) => g.title)).toEqual(["Thomas Newman", "Hans Zimmer & Benjamin Wallfisch"]);
  });

  it("uses MusicBrainz sort names so bands keep their name and people sort by surname", () => {
    const sortNames = toArtistSortNames({
      "Massive Attack": "Massive Attack",
      "Bob Dylan": "Dylan, Bob",
      "Hans Zimmer": "Zimmer, Hans",
    });
    expect(lastNameKey("Massive Attack", sortNames)).toBe("Massive Attack");
    expect(lastNameKey("Massive Attack")).toBe("Attack Massive");

    const groups = ["Massive Attack", "Bob Dylan", "Erika Lundahl"].map((title) => ({
      title,
      key: title.toLowerCase(),
      items: [],
    }));
    groups.push({ title: "Hans Zimmer & Lisa Gerrard", key: "hans zimmer|lisa gerrard", items: [] });
    const sorted = groups.sort((a, b) =>
      compareArtistGroups(a, b, { sortBy: "last_name", sortDir: "asc" }, sortNames),
    );
    // Erika Lundahl isn't on MusicBrainz, so she keeps the name-only guess.
    expect(sorted.map((g) => g.title)).toEqual([
      "Bob Dylan",
      "Erika Lundahl",
      "Massive Attack",
      "Hans Zimmer & Lisa Gerrard",
    ]);

    const records = [
      { artists: ["Massive Attack"], title: "Mezzanine", release_id: 1 },
      { artists: ["Bob Dylan"], title: "Blonde On Blonde", release_id: 2 },
    ];
    expect(
      records
        .sort((a, b) => compareAlphabetically(a, b, "artist_last_name", sortNames))
        .map((r) => r.artists[0]),
    ).toEqual(["Bob Dylan", "Massive Attack"]);
  });
});

describe("compareTitles", () => {
  it("ignores a leading A, An or The when sorting album titles", () => {
    const titles = ["The Wall", "Kid A", "A Moon Shaped Pool", "OK Computer", "An Awesome Wave", "Abbey Road"];
    expect([...titles].sort(compareTitles)).toEqual([
      "Abbey Road",
      "An Awesome Wave",
      "Kid A",
      "A Moon Shaped Pool",
      "OK Computer",
      "The Wall",
    ]);
  });

  it("keeps a title that is only an article, and sorts title shelves the same way", () => {
    expect(compareTitles("The", "Thriller")).toBeLessThan(0);
    const records = [
      { artists: ["Radiohead"], title: "A Moon Shaped Pool", release_id: 1 },
      { artists: ["Radiohead"], title: "Hail To The Thief", release_id: 2 },
    ];
    expect(records.sort((a, b) => compareAlphabetically(a, b, "title")).map((r) => r.title)).toEqual([
      "Hail To The Thief",
      "A Moon Shaped Pool",
    ]);
  });
});
