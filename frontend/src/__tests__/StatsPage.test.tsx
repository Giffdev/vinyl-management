import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { StatsPage } from "../pages/StatsPage";
import type { PortfolioStats, RarityItem } from "../types";

vi.mock("recharts", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    ResponsiveContainer: Pass,
    LineChart: Pass,
    BarChart: Pass,
    ComposedChart: Pass,
    CartesianGrid: () => null,
    XAxis: () => null,
    YAxis: () => null,
    Tooltip: () => null,
    Legend: () => null,
    ReferenceArea: () => null,
    Line: () => null,
    Bar: () => null,
  };
});

function makeRarityItem(idx: number, overrides: Partial<RarityItem> = {}): RarityItem {
  return {
    release_id: 100 + idx,
    title: `Rarity Title ${idx}`,
    artists: [`Artist ${idx}`],
    year: 2020 + (idx % 5),
    cover_image: null,
    have: idx * 5,
    want: idx * 10,
    want_have_ratio: 2.0,
    num_for_sale: 2,
    lowest_price: 50,
    display_price: 50,
    pressing_label: "2×LP · Splatter",
    edition_stamp: null,
    ...overrides,
  };
}

const BASE_STATS: PortfolioStats = {
  total_records: 10,
  records_with_purchase: 8,
  records_missing_purchase: 2,
  records_missing_purchase_date: 0,
  total_cost_usd: 400,
  fallback_value_usd: 650,
  realtime_listings_usd: 600,
  traded_cost_usd: 400,
  traded_market_usd: 650,
  traded_gain_usd: 250,
  traded_gain_pct: 62.5,
  discogs_min_usd: 500,
  discogs_median_usd: 650,
  discogs_max_usd: 900,
  discogs_value_date: "2026-12-27",
  avg_cost_usd: 50,
  avg_value_usd: 65,
  preorders_count: 0,
  preorders_spend_usd: 0,
  unassigned_count: 0,
  unassigned_spend_usd: 0,
  price_floor_usd: 2,
  winners: [],
  losers: [],
  series: [
    {
      date: "2026-12-27",
      fallback_value: 650,
      realtime_value: 600,
      cost_basis: 400,
      priced_count: 8,
      item_count: 10,
      discogs_min: 500,
      discogs_median: 650,
      discogs_max: 900,
    },
  ],
  by_style: [{ label: "Soundtrack", count: 6, spend_usd: 250, value_usd: 400 }],
  by_genre: [{ label: "Stage & Screen", count: 6, spend_usd: 250, value_usd: 400 }],
  by_year: [{ label: "2024", count: 4, spend_usd: 150, value_usd: 250 }],
  by_decade: [{ label: "2020s", count: 10, spend_usd: 400, value_usd: 650 }],
  by_retailer: [{ label: "Laced", count: 5, spend_usd: 250, value_usd: 400 }],
  by_format: [{ label: "LP", count: 9, spend_usd: 380, value_usd: 620 }],
  acquisitions_by_month: [{ month: "2026-12", count: 2, spend_usd: 100 }],
  acquisitions_confirmed_by_month: [{ month: "2026-12", count: 2, spend_usd: 100 }],
  flatline_start: null,
  flatline_end: null,
};

describe("StatsPage rarity and pressing breakdowns", () => {
  it("renders rarity strip, expandable cards, off-market pill, edition stamp, and click handler", () => {
    const onSelectRelease = vi.fn();
    const onPrepareTransition = vi.fn();
    const rarest = Array.from({ length: 6 }, (_, i) =>
      makeRarityItem(i + 1, {
        title: `Rare LP ${i + 1}`,
        num_for_sale: i === 0 ? 0 : 3,
        edition_stamp: i === 0 ? "#42 / 500" : null,
      }),
    );
    const demand = Array.from({ length: 6 }, (_, i) =>
      makeRarityItem(i + 10, {
        title: `Demand LP ${i + 1}`,
        want_have_ratio: 6 - i * 0.5,
      }),
    );

    render(
      <StatsPage
        stats={{
          ...BASE_STATS,
          rarest_pressings: rarest,
          highest_demand: demand,
          rarity_summary: {
            tracked_count: 113,
            median_have: 142,
            high_demand_count: 19,
            off_market_count: 9,
            numbered_count: 12,
          },
        }}
        loading={false}
        onSelectRelease={onSelectRelease}
        onPrepareTransition={onPrepareTransition}
      />,
    );

    expect(screen.getByText("Rarity & Demand Insights")).toBeInTheDocument();
    expect(screen.getByText("Median Owners")).toBeInTheDocument();
    expect(screen.getByText("142")).toBeInTheDocument();
    expect(screen.getByText("High Demand (>1×)")).toBeInTheDocument();
    expect(screen.getByText("Off-Market (0 Listed)")).toBeInTheDocument();
    expect(screen.getByText("Numbered Editions")).toBeInTheDocument();

    // Top 5 visible by default
    expect(screen.getByText("Rare LP 1")).toBeInTheDocument();
    expect(screen.getByText("Rare LP 5")).toBeInTheDocument();
    expect(screen.queryByText("Rare LP 6")).not.toBeInTheDocument();
    expect(screen.getByText("#42 / 500")).toBeInTheDocument();
    expect(screen.getByText("Off-market")).toBeInTheDocument();

    // Toggle Show all on Rarest card
    const toggleButtons = screen.getAllByRole("button", { name: "Show all (6)" });
    fireEvent.click(toggleButtons[0]);
    expect(screen.getByText("Rare LP 6")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show less" })).toBeInTheDocument();

    // Click row triggers transition & navigation (stub jsdom rects like CollectionPage.test.tsx)
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.hasAttribute("data-transition-cover")) {
          return {
            top: 210,
            left: 50,
            right: 90,
            bottom: 250,
            width: 40,
            height: 40,
            x: 50,
            y: 210,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return {
          top: 200,
          left: 40,
          right: 440,
          bottom: 260,
          width: 400,
          height: 60,
          x: 40,
          y: 200,
          toJSON: () => ({}),
        } as DOMRect;
      });
    try {
      fireEvent.click(screen.getByText("Rare LP 1").closest("button")!);
      expect(onPrepareTransition).toHaveBeenCalledTimes(1);
      expect(onPrepareTransition).toHaveBeenCalledWith({
        releaseId: 101,
        cardRect: { top: 200, left: 40, width: 400, height: 60 },
        coverRect: { top: 210, left: 50, width: 40, height: 40 },
      });
      expect(onSelectRelease).toHaveBeenCalledWith(101);
    } finally {
      rectSpy.mockRestore();
    }
  });

  it("renders pressing & variant breakdowns with 7-bucket finish colors, disc configs, traits, and genres", () => {
    render(
      <StatsPage
        stats={{
          ...BASE_STATS,
          pressing_breakdown: {
            total_discs: 24,
            colored_count: 8,
            standard_black_count: 2,
            by_finish: [
              { label: "Liquid-Filled", count: 1, pct: 10, spend_usd: 80, value_usd: 150 },
              { label: "Picture Disc", count: 1, pct: 10, spend_usd: 40, value_usd: 60 },
              { label: "Splatter", count: 2, pct: 20, spend_usd: 90, value_usd: 140 },
              { label: "Marble / Swirl / Galaxy", count: 1, pct: 10, spend_usd: 50, value_usd: 80 },
              { label: "Translucent / Clear", count: 2, pct: 20, spend_usd: 70, value_usd: 100 },
              { label: "Solid Colored", count: 1, pct: 10, spend_usd: 30, value_usd: 40 },
              { label: "Classic Black", count: 2, pct: 20, spend_usd: 40, value_usd: 80 },
            ],
            by_disc_config: [
              { label: "Box Set", count: 1, pct: 10, spend_usd: 100, value_usd: 200 },
              { label: "2×LP", count: 5, pct: 50, spend_usd: 200, value_usd: 320 },
              { label: "1×LP", count: 4, pct: 40, spend_usd: 100, value_usd: 130 },
            ],
            by_edition_trait: [
              { label: "Limited Edition", count: 6, pct: 60, spend_usd: 260, value_usd: 450 },
              { label: "Gatefold", count: 4, pct: 40, spend_usd: 180, value_usd: 280 },
            ],
          },
        }}
        loading={false}
        onSelectRelease={vi.fn()}
      />,
    );

    expect(screen.getByText("Pressing & Variant Breakdowns")).toBeInTheDocument();
    expect(screen.getByText(/24 total discs · 80% colored \(8\/10\)/)).toBeInTheDocument();
    const finishBar = screen.getByRole("img", { name: "Vinyl finish mix bar" });
    expect(within(finishBar).getAllByTitle(/\(\d+\.\d%\)/)).toHaveLength(7);
    expect(screen.getByTitle("Liquid-Filled: 1 (10.0%)")).toHaveStyle({
      backgroundColor: "#6eb5c0",
    });
    expect(screen.getByTitle("Classic Black: 2 (20.0%)")).toHaveStyle({
      backgroundColor: "#4a423a",
    });
    expect(screen.getByText("Disc Configurations")).toBeInTheDocument();
    expect(screen.getByText("Collector Traits")).toBeInTheDocument();
    expect(screen.getByText("Limited Edition")).toBeInTheDocument();
    expect(screen.getByText("Genres")).toBeInTheDocument();
    expect(screen.queryByText("Formats & Editions")).not.toBeInTheDocument();
  });

  it("gracefully hides rarity section and falls back to Formats & Editions when new fields are absent", () => {
    render(
      <StatsPage
        stats={BASE_STATS}
        loading={false}
        onSelectRelease={vi.fn()}
      />,
    );

    expect(screen.queryByText("Rarity & Demand Insights")).not.toBeInTheDocument();
    expect(screen.queryByText("Pressing & Variant Breakdowns")).not.toBeInTheDocument();
    expect(screen.getByText("Formats & Editions")).toBeInTheDocument();
    expect(screen.getByText("Genres")).toBeInTheDocument();
  });
});
