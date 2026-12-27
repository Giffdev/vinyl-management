import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PhysicsPressingCrate } from "../components/PhysicsPressingCrate";
import * as discPhysics from "../lib/discPhysics";
import * as useAnimatedMount from "../lib/useAnimatedMount";
import type { ReleaseSummary } from "../types";

vi.mock("../lib/discSpriteCache", () => ({
  getDiscSprite: () => null,
}));

function makeRelease(
  releaseId: number,
  title: string,
  formatText: string,
  qty = "1",
): ReleaseSummary {
  return {
    instance_id: releaseId * 10,
    release_id: releaseId,
    folder_id: 0,
    date_added: "2026-01-01",
    rating: 0,
    title,
    artists: [`Artist ${releaseId}`],
    year: 2024,
    genres: ["Rock"],
    styles: [],
    labels: [],
    formats: [{ name: "Vinyl", qty, text: formatText, descriptions: ["LP"] }],
    cover_image: null,
    thumb: null,
    master_id: null,
    media_condition: null,
    sleeve_condition: null,
    notes_text: null,
    lowest_price: 40,
    num_for_sale: 2,
    price_updated_at: null,
    track_titles: [],
    purchase: null,
    valuation: {
      fallback_value: 40,
      value_source: "marketplace",
      traded_market_value: 40,
      last_known_price: 40,
      gain_usd: null,
      gain_pct: null,
    },
  };
}

describe("PhysicsPressingCrate", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("defaults to including Classic Black discs, respawns on Re-drop, resets Zero-G, and filters to All Colored", () => {
    const spawnSpy = vi.spyOn(discPhysics, "spawnBodiesForCrate");
    const items = [
      makeRelease(1, "Crimson Tide", "Red Splatter"),
      makeRelease(2, "Golden Hour", "Translucent Gold"),
      makeRelease(3, "Midnight Pressing", "Black"),
    ];

    render(<PhysicsPressingCrate items={items} onOpenRelease={vi.fn()} />);

    const initialCalls = spawnSpy.mock.calls.length;
    expect(initialCalls).toBe(1);
    expect(spawnSpy.mock.calls[0][0]).toHaveLength(3);

    const allDiscsBtn = screen.getByRole("button", { name: /All Discs\s*3/i });
    const coloredBtn = screen.getByRole("button", { name: /All Colored\s*2/i });
    expect(allDiscsBtn).toHaveAttribute("aria-pressed", "true");
    expect(coloredBtn).toHaveAttribute("aria-pressed", "false");

    const zeroGBtn = screen.getByRole("button", { name: /Zero-G/i });
    expect(zeroGBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(zeroGBtn);
    expect(zeroGBtn).toHaveAttribute("aria-pressed", "true");

    const redropBtn = screen.getByRole("button", { name: /Re-drop/i });
    fireEvent.click(redropBtn);

    expect(spawnSpy.mock.calls.length).toBe(initialCalls + 1);
    expect(zeroGBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(coloredBtn);
    expect(coloredBtn).toHaveAttribute("aria-pressed", "true");
    expect(allDiscsBtn).toHaveAttribute("aria-pressed", "false");
    expect(spawnSpy.mock.calls.length).toBe(initialCalls + 2);
    expect(spawnSpy.mock.calls[spawnSpy.mock.calls.length - 1][0]).toHaveLength(2);

    fireEvent.click(allDiscsBtn);
    expect(allDiscsBtn).toHaveAttribute("aria-pressed", "true");
    expect(spawnSpy.mock.calls[spawnSpy.mock.calls.length - 1][0]).toHaveLength(3);
  });

  it("defaults to All LPs, prefers multi-LP default selection with set badge, and toggles to 1 Hero / Release", () => {
    vi.spyOn(useAnimatedMount, "prefersReducedMotion").mockReturnValue(true);
    const spawnSpy = vi.spyOn(discPhysics, "spawnBodiesForCrate");
    const items = [
      makeRelease(1, "Solo First", "Red Splatter", "1"),
      makeRelease(2, "Double Deluxe", "Translucent Gold", "2"),
      makeRelease(3, "Triple Box", "Blue Marble", "3"),
    ];

    render(<PhysicsPressingCrate items={items} onOpenRelease={vi.fn()} />);

    const initialCalls = spawnSpy.mock.calls.length;
    const allLpsBtn = screen.getByRole("button", { name: /All LPs \(6\)/i });
    const heroBtn = screen.getByRole("button", { name: /1 Hero \/ Release/i });

    expect(allLpsBtn).toHaveAttribute("aria-pressed", "true");
    expect(heroBtn).toHaveAttribute("aria-pressed", "false");
    expect(spawnSpy.mock.calls[0][0]).toHaveLength(6);
    expect(screen.getByRole("heading", { name: "Triple Box" })).toBeInTheDocument();
    expect(screen.getByText(/LP 1\/3 · 3-disc set/i)).toBeInTheDocument();

    fireEvent.click(heroBtn);

    expect(heroBtn).toHaveAttribute("aria-pressed", "true");
    expect(allLpsBtn).toHaveAttribute("aria-pressed", "false");
    expect(spawnSpy.mock.calls.length).toBe(initialCalls + 1);
    expect(spawnSpy.mock.calls[spawnSpy.mock.calls.length - 1][0]).toHaveLength(3);
    expect(screen.queryByText(/disc set/i)).not.toBeInTheDocument();

    fireEvent.click(allLpsBtn);

    expect(allLpsBtn).toHaveAttribute("aria-pressed", "true");
    expect(spawnSpy.mock.calls[spawnSpy.mock.calls.length - 1][0]).toHaveLength(6);
    expect(screen.getByText(/LP 1\/3 · 3-disc set/i)).toBeInTheDocument();
  });

  it("renders the floating detail card and dismisses it cleanly on close", () => {
    vi.spyOn(useAnimatedMount, "prefersReducedMotion").mockReturnValue(true);
    const items = [
      makeRelease(1, "Crimson Tide", "Red Splatter"),
      makeRelease(2, "Golden Hour", "Translucent Gold"),
    ];

    render(<PhysicsPressingCrate items={items} onOpenRelease={vi.fn()} />);

    const closeBtn = screen.getByRole("button", { name: "Close disc details" });
    expect(closeBtn).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Crimson Tide" })).toBeInTheDocument();

    fireEvent.click(closeBtn);

    expect(screen.queryByRole("button", { name: "Close disc details" })).not.toBeInTheDocument();
    expect(screen.getByText(/Tap any disc to inspect/i)).toBeInTheDocument();
  });

  it("starts with tuning drawer collapsed, opens on Tune click with 3 throw sliders, updates without respawning, resets, and collapses", () => {
    vi.spyOn(useAnimatedMount, "prefersReducedMotion").mockReturnValue(true);
    const spawnSpy = vi.spyOn(discPhysics, "spawnBodiesForCrate");
    const items = [
      makeRelease(1, "Crimson Tide", "Red Splatter"),
      makeRelease(2, "Golden Hour", "Translucent Gold"),
    ];

    render(<PhysicsPressingCrate items={items} onOpenRelease={vi.fn()} />);

    const initialCalls = spawnSpy.mock.calls.length;
    const tuneBtn = screen.getByRole("button", { name: /Tune/i });
    expect(tuneBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("slider", { name: "Explosion Power" })).not.toBeInTheDocument();

    fireEvent.click(tuneBtn);
    expect(tuneBtn).toHaveAttribute("aria-pressed", "true");

    const explosionSlider = screen.getByRole("slider", { name: "Explosion Power" });
    const thresholdSlider = screen.getByRole("slider", { name: "Fling Threshold" });
    const bounceSlider = screen.getByRole("slider", { name: "Bounciness" });

    expect(screen.getAllByRole("slider")).toHaveLength(3);
    expect(explosionSlider).toHaveValue("3");
    expect(thresholdSlider).toHaveValue("500");
    expect(bounceSlider).toHaveValue("0.7");

    fireEvent.change(explosionSlider, { target: { value: "3.6" } });
    fireEvent.change(thresholdSlider, { target: { value: "725" } });
    fireEvent.change(bounceSlider, { target: { value: "0.75" } });

    expect(screen.getByText("3.6×")).toBeInTheDocument();
    expect(screen.getByText("725 px/s")).toBeInTheDocument();
    expect(screen.getByText("0.75")).toBeInTheDocument();
    expect(spawnSpy.mock.calls.length).toBe(initialCalls);

    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(explosionSlider).toHaveValue("3");
    expect(thresholdSlider).toHaveValue("500");
    expect(bounceSlider).toHaveValue("0.7");

    fireEvent.click(tuneBtn);
    expect(tuneBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("slider", { name: "Explosion Power" })).not.toBeInTheDocument();
  });
});
