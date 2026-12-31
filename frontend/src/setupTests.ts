import "@testing-library/jest-dom";
import { afterEach } from "vitest";

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

if (typeof window !== "undefined" && !("ResizeObserver" in window)) {
  (window as unknown as { ResizeObserver: typeof ResizeObserverMock }).ResizeObserver =
    ResizeObserverMock;
}

afterEach(async () => {
  // Imported lazily so test files can still vi.mock what the cache depends on.
  const { forgetReleaseDetails } = await import("./lib/releaseDetailCache");
  forgetReleaseDetails();
  try {
    window.sessionStorage.clear();
  } catch {
    // Ignore environments without accessible sessionStorage
  }
});
