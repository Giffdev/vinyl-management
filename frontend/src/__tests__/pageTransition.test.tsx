import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  capturePageSnapshot,
  computePageSlideTravel,
  runPageTransition,
} from "../lib/pageTransition";

function makeRect(top: number, left: number, width: number, height: number): DOMRect {
  return {
    top,
    left,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

describe("pageTransition", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("clamps horizontal slide travel between 48px (mobile) and 84px (desktop)", () => {
    expect(computePageSlideTravel(390)).toBe(48);
    expect(computePageSlideTravel(800)).toBe(64);
    expect(computePageSlideTravel(1280)).toBe(84);
  });

  it("sanitizes cloned outgoing markup and preserves scroll offset when resetScroll is true", () => {
    const scrollEl = document.createElement("div");
    scrollEl.className = "app-scroll";
    scrollEl.scrollTop = 240;

    const stageEl = document.createElement("div");
    const bodyEl = document.createElement("div");
    bodyEl.innerHTML = `
      <div id="dup-id" data-testid="dup-test" data-release-card="99" role="region" aria-label="Old">
        <button data-transition-cover name="old-btn"><span data-transition-cover-media>Open</span></button>
      </div>
    `;
    stageEl.appendChild(bodyEl);
    scrollEl.appendChild(stageEl);
    document.body.appendChild(scrollEl);

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this === scrollEl) return makeRect(0, 0, 1024, 700);
      if (this === stageEl) return makeRect(0, 0, 1024, 1400);
      return makeRect(0, 0, 1024, 1400);
    });

    const snap = capturePageSnapshot(stageEl, bodyEl, 1, { resetScroll: true });
    expect(snap).not.toBeNull();
    const ghost = snap!.ghostEl;
    expect(ghost.className).toBe("page-ghost-layer");
    expect(ghost.getAttribute("aria-hidden")).toBe("true");
    expect(ghost.style.height).toBe("780px");
    expect(ghost.style.overflow).toBe("hidden");
    expect((ghost.firstElementChild as HTMLElement).style.transform).toBe(
      "translate3d(0, -240px, 0)",
    );
    expect(ghost.querySelector("[id]")).toBeNull();
    expect(ghost.querySelector("[data-testid]")).toBeNull();
    expect(ghost.querySelector("[data-release-card]")).toBeNull();
    expect(ghost.querySelector("[data-transition-cover]")).toBeNull();
    expect(ghost.querySelector("[data-transition-cover-media]")).toBeNull();
    expect(ghost.querySelector("[role]")).toBeNull();
    expect(ghost.querySelector("[aria-label]")).toBeNull();
    expect(ghost.querySelector("[name]")).toBeNull();
    expect((ghost.querySelector("button") as HTMLButtonElement).tabIndex).toBe(-1);
  });

  it("sweeps ghost out and incoming in along dir, cleans up on finish, and cancels cleanly", async () => {
    const origAnimate = Element.prototype.animate;
    const records: Array<{
      el: Element;
      keyframes: Keyframe[];
      cancelled: boolean;
      resolve: () => void;
    }> = [];
    Element.prototype.animate = vi.fn(function (
      this: Element,
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
    ): Animation {
      let resolveFinished!: () => void;
      const finished = new Promise<Animation>((resolve) => {
        resolveFinished = () => resolve({} as Animation);
      });
      const rec = {
        el: this,
        keyframes: Array.isArray(keyframes) ? keyframes : [],
        cancelled: false,
        resolve: resolveFinished,
      };
      records.push(rec);
      return {
        finished,
        cancel: () => {
          rec.cancelled = true;
        },
        finish: () => resolveFinished(),
        play: vi.fn(),
        pause: vi.fn(),
        onfinish: null,
        oncancel: null,
      } as unknown as Animation;
    });

    try {
      const stageEl = document.createElement("div");
      const oldBody = document.createElement("div");
      oldBody.textContent = "Old Page";
      stageEl.appendChild(oldBody);
      document.body.appendChild(stageEl);

      vi.spyOn(stageEl, "getBoundingClientRect").mockReturnValue(makeRect(0, 0, 1280, 720));
      vi.spyOn(oldBody, "getBoundingClientRect").mockReturnValue(makeRect(0, 0, 1280, 500));

      const snap1 = capturePageSnapshot(stageEl, oldBody, 1)!;
      const newBody = document.createElement("div");
      newBody.textContent = "New Page";
      stageEl.replaceChild(newBody, oldBody);

      const onComplete = vi.fn();
      runPageTransition(stageEl, newBody, snap1, onComplete);
      expect(stageEl.querySelectorAll(".page-ghost-layer")).toHaveLength(1);
      expect(records[0].keyframes[1].transform).toBe("translate3d(-84px, 0, 0)");
      expect(records[1].keyframes[0].transform).toBe("translate3d(84px, 0, 0)");

      await act(async () => {
        for (const r of records) r.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(stageEl.querySelectorAll(".page-ghost-layer")).toHaveLength(0);
      expect(onComplete).toHaveBeenCalledTimes(1);

      // Cancel test (rapid re-click)
      vi.spyOn(newBody, "getBoundingClientRect").mockReturnValue(makeRect(0, 0, 1280, 500));
      const snap2 = capturePageSnapshot(stageEl, newBody, -1)!;
      const onCancelledDone = vi.fn();
      const handle = runPageTransition(stageEl, newBody, snap2, onCancelledDone);
      expect(stageEl.querySelectorAll(".page-ghost-layer")).toHaveLength(1);
      handle.cancel();
      expect(stageEl.querySelectorAll(".page-ghost-layer")).toHaveLength(0);
      expect(onCancelledDone).not.toHaveBeenCalled();
    } finally {
      Element.prototype.animate = origAnimate;
    }
  });

  it("prunes offscreen walnut-shelf-block nodes and zeroes offscreen and cleaned-up canvases", () => {
    const origAnimate = Element.prototype.animate;
    Element.prototype.animate = vi.fn(() => {
      let resolveFinished!: () => void;
      const finished = new Promise<Animation>((resolve) => {
        resolveFinished = () => resolve({} as Animation);
      });
      return {
        finished,
        cancel: vi.fn(),
        finish: () => resolveFinished(),
        play: vi.fn(),
        pause: vi.fn(),
        onfinish: null,
        oncancel: null,
      } as unknown as Animation;
    });

    try {
      const scrollEl = document.createElement("div");
      scrollEl.className = "app-scroll";
      const stageEl = document.createElement("div");
      const bodyEl = document.createElement("div");
      bodyEl.innerHTML = `
        <div class="walnut-shelf-block" id="shelf-above"><img src="/a.jpg" alt="a" /></div>
        <div class="walnut-shelf-block" id="shelf-visible"><img src="/b.jpg" alt="b" /></div>
        <div class="walnut-shelf-block" id="shelf-below"><img src="/c.jpg" alt="c" /></div>
        <canvas id="canvas-visible" width="200" height="200"></canvas>
        <canvas id="canvas-offscreen" width="200" height="200"></canvas>
      `;
      stageEl.appendChild(bodyEl);
      scrollEl.appendChild(stageEl);
      document.body.appendChild(scrollEl);

      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
        this: HTMLElement,
      ) {
        if (this === scrollEl) return makeRect(0, 0, 1024, 500);
        if (this === stageEl) return makeRect(0, 0, 1024, 1500);
        if (this.id === "shelf-above") return makeRect(-400, 0, 1024, 220);
        if (this.id === "shelf-visible") return makeRect(100, 0, 1024, 220);
        if (this.id === "shelf-below") return makeRect(900, 0, 1024, 220);
        if (this.id === "canvas-visible") return makeRect(150, 0, 200, 200);
        if (this.id === "canvas-offscreen") return makeRect(1100, 0, 200, 200);
        return makeRect(0, 0, 1024, 1500);
      });

      const snap = capturePageSnapshot(stageEl, bodyEl, 1)!;
      const ghost = snap.ghostEl;
      expect(ghost.querySelectorAll("img")).toHaveLength(1);
      expect(ghost.querySelector("img")?.getAttribute("src")).toBe("/b.jpg");

      const clonedCanvases = Array.from(ghost.querySelectorAll("canvas"));
      expect(clonedCanvases).toHaveLength(2);
      expect(clonedCanvases[0].width).toBe(200);
      expect(clonedCanvases[1].width).toBe(0);
      expect(clonedCanvases[1].height).toBe(0);

      const newBody = document.createElement("div");
      stageEl.replaceChild(newBody, bodyEl);
      const handle = runPageTransition(stageEl, newBody, snap);
      handle.cancel();
      expect(clonedCanvases[0].width).toBe(0);
      expect(clonedCanvases[0].height).toBe(0);
    } finally {
      Element.prototype.animate = origAnimate;
    }
  });
});
