import { afterEach, describe, expect, it, vi } from "vitest";
import { GROUP_MODES, readViewPref, saveViewPref } from "../lib/viewPrefs";

describe("viewPrefs", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("round-trips a valid value", () => {
    saveViewPref("k", "artist");
    expect(readViewPref("k", GROUP_MODES, "none")).toBe("artist");
  });

  it("falls back on a corrupted value", () => {
    window.localStorage.setItem("k", "{bad");
    expect(readViewPref("k", GROUP_MODES, "none")).toBe("none");
  });

  it("survives restricted storage", () => {
    const fail = () => {
      throw new DOMException("denied", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(fail);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(fail);
    expect(() => saveViewPref("k", "series")).not.toThrow();
    expect(readViewPref("k", GROUP_MODES, "none")).toBe("none");
  });
});
