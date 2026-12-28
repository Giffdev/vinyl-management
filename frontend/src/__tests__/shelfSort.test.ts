import { describe, expect, it } from "vitest";
import { compareArtistGroups, lastNameKey } from "../lib/shelfSort";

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
});
