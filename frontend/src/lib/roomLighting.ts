import { useSyncExternalStore } from "react";

/**
 * Time-of-day room lighting. Only the lamp layers of the listening room change (see the
 * `--room-*`, `--sleeve-lamp*` and `--plank-*` tokens in index.css); the canvas, ink and
 * surfaces stay fixed so contrast is the same in every palette. Zero-API: the choice is
 * kept in localStorage, so it works the same in the static showcase.
 */
export type RoomLight = "morning" | "afternoon" | "evening" | "night";
export type RoomLightMode = "auto" | RoomLight;

export const ROOM_LIGHTS: ReadonlyArray<{ id: RoomLight; label: string }> = [
  { id: "morning", label: "Morning" },
  { id: "afternoon", label: "Afternoon" },
  { id: "evening", label: "Evening" },
  { id: "night", label: "Late night" },
];

export const ROOM_LIGHT_STORAGE_KEY = "vinyl_room_light_v1";
const READY_CLASS = "room-light-ready";
const CLOCK_TICK_MS = 60_000;

export function roomLightForHour(hour: number): RoomLight {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 21) return "evening";
  return "night";
}

export function roomLightLabel(light: RoomLight): string {
  return ROOM_LIGHTS.find((item) => item.id === light)?.label ?? light;
}

function isRoomLightMode(value: unknown): value is RoomLightMode {
  return value === "auto" || ROOM_LIGHTS.some((item) => item.id === value);
}

function readStoredMode(): RoomLightMode {
  try {
    const stored = window.localStorage.getItem(ROOM_LIGHT_STORAGE_KEY);
    return isRoomLightMode(stored) ? stored : "auto";
  } catch {
    return "auto";
  }
}

export interface RoomLightState {
  mode: RoomLightMode;
  light: RoomLight;
}

let state: RoomLightState | null = null;
const listeners = new Set<() => void>();

function resolve(mode: RoomLightMode): RoomLightState {
  return { mode, light: mode === "auto" ? roomLightForHour(new Date().getHours()) : mode };
}

function getState(): RoomLightState {
  if (state === null) state = resolve(readStoredMode());
  return state;
}

function update(mode: RoomLightMode): void {
  const next = resolve(mode);
  const current = getState();
  document.documentElement.dataset.roomLight = next.light;
  if (next.mode === current.mode && next.light === current.light) return;
  state = next;
  listeners.forEach((listener) => listener());
}

export function setRoomLightMode(mode: RoomLightMode): void {
  try {
    window.localStorage.setItem(ROOM_LIGHT_STORAGE_KEY, mode);
  } catch {
    // Private mode or storage disabled: the choice still applies for this visit.
  }
  update(mode);
}

/**
 * Call once before the first render, so the room is painted in the right light (no flash),
 * then follows the clock while in Auto. Palette fades are only enabled after first paint.
 */
export function startRoomLighting(): () => void {
  const root = document.documentElement;
  state = resolve(readStoredMode());
  root.dataset.roomLight = state.light;
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => root.classList.add(READY_CLASS));
  });
  const tick = () => update(getState().mode);
  const timer = window.setInterval(tick, CLOCK_TICK_MS);
  const onVisible = () => {
    if (document.visibilityState === "visible") tick();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === ROOM_LIGHT_STORAGE_KEY) update(readStoredMode());
  };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("storage", onStorage);
  return () => {
    cancelAnimationFrame(frame);
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("storage", onStorage);
    root.classList.remove(READY_CLASS);
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useRoomLight(): RoomLightState {
  return useSyncExternalStore(subscribe, getState, getState);
}
