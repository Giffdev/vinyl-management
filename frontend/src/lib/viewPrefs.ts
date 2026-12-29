import type { CollectionGroupMode } from "../types";

export const VIEW_MODES = ["grid", "table"] as const;
export const GROUP_MODES: readonly CollectionGroupMode[] = ["none", "series", "artist"];

export function saveViewPref(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage may be full or restricted; the choice still applies to this visit.
  }
}

export function readViewPref<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: NoInfer<T>,
): T {
  try {
    const raw = window.localStorage.getItem(key);
    const match = allowed.find((value) => value === raw);
    if (match) return match;
  } catch {
    // Storage may be restricted.
  }
  return fallback;
}