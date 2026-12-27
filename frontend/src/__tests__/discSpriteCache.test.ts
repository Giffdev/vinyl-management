import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDiscFallbackKey,
  buildDiscSpriteKey,
  cancelDiscSpriteCacheCleanup,
  clearDiscSpriteCache,
  getDiscSprite,
  scheduleDiscSpriteCacheCleanup,
} from "../lib/discSpriteCache";
import type { VinylDiscSpec } from "../lib/vinylPressing";
import * as vinylTexture from "../lib/vinylTexture";

const BLACK_DISC: VinylDiscSpec = {
  label: "Black",
  finish: "black",
  base: "#151619",
  secondary: "#2a2d33",
  labelColor: "#c89648",
};

const PICTURE_DISC: VinylDiscSpec = {
  label: "Picture Disc",
  finish: "picture",
  base: "#d8d4cc",
  secondary: "#23252b",
  labelColor: "#c89648",
};

function installMockCanvas() {
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    moveTo: vi.fn(),
    closePath: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    translate: vi.fn(),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  } as unknown as CanvasRenderingContext2D;
  return vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockImplementation((kind: string) => (kind === "2d" ? ctx : null));
}

describe("discSpriteCache", () => {
  beforeEach(() => {
    clearDiscSpriteCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearDiscSpriteCache();
  });

  it("shares fallback canvases across releases with identical visual style and zeroes on clear", () => {
    installMockCanvas();
    vi.spyOn(vinylTexture, "requestVinylDiscTextureUrl").mockResolvedValue(null);
    vi.spyOn(vinylTexture, "requestVinylGroovesOverlayUrl").mockResolvedValue(null);

    const a = getDiscSprite({ releaseId: 1, discIdx: 0, disc: BLACK_DISC });
    const b = getDiscSprite({ releaseId: 2, discIdx: 1, disc: { ...BLACK_DISC } });
    expect(a).not.toBeNull();
    expect(b).toBe(a);
    expect(a!.width).toBe(128);
    expect(a!.height).toBe(128);

    expect(buildDiscFallbackKey(BLACK_DISC)).toBe(buildDiscFallbackKey({ ...BLACK_DISC }));
    expect(
      buildDiscSpriteKey({ releaseId: 1, discIdx: 0, disc: BLACK_DISC }),
    ).not.toBe(buildDiscSpriteKey({ releaseId: 2, discIdx: 1, disc: BLACK_DISC }));

    clearDiscSpriteCache();
    expect(a!.width).toBe(0);
    expect(a!.height).toBe(0);
  });

  it("requests uncached textures, revokes temporary blob URLs, and loads pre-formatted coverSrc directly for picture discs", async () => {
    installMockCanvas();
    const texSpy = vi
      .spyOn(vinylTexture, "requestVinylDiscTextureUrl")
      .mockResolvedValue("blob:http://localhost/temp-disc-1");
    vi.spyOn(vinylTexture, "requestVinylGroovesOverlayUrl").mockResolvedValue(null);

    const revokeSpy = vi.fn();
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeSpy,
    });

    const loadedSrcs: string[] = [];
    const origImage = globalThis.Image;
    class MockImage {
      naturalWidth = 160;
      naturalHeight = 160;
      width = 160;
      height = 160;
      referrerPolicy = "";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(val: string) {
        loadedSrcs.push(val);
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", MockImage);

    try {
      let readyCount = 0;
      getDiscSprite({ releaseId: 10, discIdx: 0, disc: BLACK_DISC }, () => {
        readyCount += 1;
      });
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(texSpy).toHaveBeenCalledWith(
        expect.objectContaining({ seed: "10-0", size: 128, mini: true, cache: false }),
      );
      expect(revokeSpy).toHaveBeenCalledWith("blob:http://localhost/temp-disc-1");
      expect(readyCount).toBe(1);

      getDiscSprite({
        releaseId: 20,
        discIdx: 0,
        disc: PICTURE_DISC,
        coverSrc: "/api/covers/20/image?v=123&w=160",
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(loadedSrcs).toContain("/api/covers/20/image?v=123&w=160");

      getDiscSprite({
        releaseId: 21,
        discIdx: 0,
        disc: PICTURE_DISC,
        coverSrc: "./covers/thumbs/21_w160.jpg?v=9",
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(loadedSrcs).toContain("./covers/thumbs/21_w160.jpg?v=9");
    } finally {
      vi.stubGlobal("Image", origImage);
    }
  });

  it("supports delayed cleanup cancellation and execution", () => {
    vi.useFakeTimers();
    installMockCanvas();
    vi.spyOn(vinylTexture, "requestVinylDiscTextureUrl").mockResolvedValue(null);
    vi.spyOn(vinylTexture, "requestVinylGroovesOverlayUrl").mockResolvedValue(null);

    const sprite = getDiscSprite({ releaseId: 5, discIdx: 0, disc: BLACK_DISC })!;
    scheduleDiscSpriteCacheCleanup(500);
    vi.advanceTimersByTime(300);
    cancelDiscSpriteCacheCleanup();
    vi.advanceTimersByTime(500);
    expect(sprite.width).toBe(128);

    scheduleDiscSpriteCacheCleanup(500);
    vi.advanceTimersByTime(500);
    expect(sprite.width).toBe(0);
    expect(sprite.height).toBe(0);
  });

  it("shares upgraded canvases by visual style for pattern-free black and solid finishes", async () => {
    installMockCanvas();
    const texSpy = vi
      .spyOn(vinylTexture, "requestVinylDiscTextureUrl")
      .mockResolvedValue("blob:http://localhost/shared-disc");
    vi.spyOn(vinylTexture, "requestVinylGroovesOverlayUrl").mockResolvedValue(null);
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });

    const origImage = globalThis.Image;
    class MockImage {
      naturalWidth = 128;
      naturalHeight = 128;
      width = 128;
      height = 128;
      referrerPolicy = "";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", MockImage);

    try {
      const solidDisc: VinylDiscSpec = {
        label: "Solid Gold",
        finish: "solid",
        base: "#c89648",
        secondary: "#e2b870",
        labelColor: "#1a1714",
      };
      getDiscSprite({ releaseId: 101, discIdx: 0, disc: BLACK_DISC });
      getDiscSprite({ releaseId: 102, discIdx: 1, disc: { ...BLACK_DISC } });
      getDiscSprite({ releaseId: 201, discIdx: 0, disc: solidDisc });
      getDiscSprite({ releaseId: 202, discIdx: 0, disc: { ...solidDisc } });
      await new Promise((resolve) => setTimeout(resolve, 10));

      // Only 1 upgrade request per distinct pattern-free style (black + solid)
      expect(texSpy).toHaveBeenCalledTimes(2);

      const blackA = getDiscSprite({ releaseId: 101, discIdx: 0, disc: BLACK_DISC });
      const blackB = getDiscSprite({ releaseId: 999, discIdx: 2, disc: { ...BLACK_DISC } });
      const solidA = getDiscSprite({ releaseId: 201, discIdx: 0, disc: solidDisc });
      const solidB = getDiscSprite({ releaseId: 888, discIdx: 1, disc: { ...solidDisc } });

      expect(blackA).toBe(blackB);
      expect(solidA).toBe(solidB);
      expect(blackA).not.toBe(solidA);
    } finally {
      vi.stubGlobal("Image", origImage);
    }
  });
});
