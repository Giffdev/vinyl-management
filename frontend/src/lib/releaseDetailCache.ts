import { useCallback, useEffect, useMemo, useRef } from "react";
import type { ReleaseDetail } from "../types";
import { api } from "./api";

const MAX_CACHED_DETAILS = 200;
const PREFETCH_FRESH_MS = 60_000;
const HOVER_INTENT_MS = 100;
const MAX_PRELOADED_IMAGES = 8;

interface CachedDetail {
  detail: ReleaseDetail;
  storedAt: number;
}

const details = new Map<number, CachedDetail>();
const inFlight = new Map<number, Promise<ReleaseDetail>>();
let generation = 0;

export function cachedReleaseDetail(releaseId: number): ReleaseDetail | null {
  return details.get(releaseId)?.detail ?? null;
}

export function rememberReleaseDetail(detail: ReleaseDetail): void {
  const id = detail.release_id;
  if (details.get(id)?.detail === detail) return;
  details.delete(id);
  details.set(id, { detail, storedAt: Date.now() });
  while (details.size > MAX_CACHED_DETAILS) {
    const oldest = details.keys().next().value;
    if (oldest === undefined) break;
    details.delete(oldest);
  }
}

/** Fetches a release's detail, joining a request for the same release that is already on its way. */
export function loadReleaseDetail(releaseId: number): Promise<ReleaseDetail> {
  const pending = inFlight.get(releaseId);
  if (pending) return pending;
  const startedIn = generation;
  const request = api
    .getRelease(releaseId)
    .then((detail) => {
      if (startedIn === generation) rememberReleaseDetail(detail);
      return detail;
    })
    .finally(() => {
      if (inFlight.get(releaseId) === request) inFlight.delete(releaseId);
    });
  inFlight.set(releaseId, request);
  return request;
}

/** Warms the browser cache with the back cover and side art the stage shows as soon as the record opens. */
function preloadStageImages(detail: ReleaseDetail): void {
  if (typeof Image === "undefined") return;
  const art = detail.media_art_hidden ? null : detail.media_art;
  const urls = [
    detail.back_cover_image,
    ...(art?.labels ?? []),
    ...(art?.discs ?? []),
    ...(art?.shells ?? []),
  ].filter((url): url is string => Boolean(url));
  for (const url of [...new Set(urls)].slice(0, MAX_PRELOADED_IMAGES)) {
    const img = new Image();
    img.referrerPolicy = "no-referrer";
    img.decoding = "async";
    img.src = url;
  }
}

export function prefetchReleaseDetail(releaseId: number): void {
  // Sandbox releases use negative ids and never come from the server.
  if (!Number.isInteger(releaseId) || releaseId <= 0 || inFlight.has(releaseId)) return;
  const cached = details.get(releaseId);
  if (cached && Date.now() - cached.storedAt < PREFETCH_FRESH_MS) return;
  loadReleaseDetail(releaseId).then(preloadStageImages, () => {
    // Opening the record retries and reports the failure.
  });
}

export function forgetReleaseDetails(): void {
  generation += 1;
  details.clear();
  inFlight.clear();
}

/**
 * Pointer and focus handlers that prefetch a release's detail once the user shows intent to open it:
 * after a short hover, or right away on focus or press (touch screens have no hover).
 */
export function useReleaseDetailPrefetch(enabled = true) {
  const timerRef = useRef<number | null>(null);
  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  useEffect(() => cancel, [cancel]);

  return useMemo(
    () => ({
      hoverStart: (releaseId: number) => {
        cancel();
        if (!enabled) return;
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          prefetchReleaseDetail(releaseId);
        }, HOVER_INTENT_MS);
      },
      hoverEnd: cancel,
      now: (releaseId: number) => {
        cancel();
        if (enabled) prefetchReleaseDetail(releaseId);
      },
    }),
    [enabled, cancel],
  );
}
