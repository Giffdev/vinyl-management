import { Flame, Gem, Info, Palette, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ColorSpectrumLab } from "../components/ColorSpectrumLab";
import { CoverArt } from "../components/CoverArt";
import { PhysicsPressingCrate } from "../components/PhysicsPressingCrate";
import { api } from "../lib/api";
import { withCoverWidth } from "../lib/coverUrl";
import { formatPct, formatUsd } from "../lib/format";
import { prepareTransitionFromElement } from "../lib/transitionOrigin";
import { useSlidingPill } from "../lib/useSlidingPill";
import type {
  CoverPaletteMap,
  PortfolioStats,
  RarityItem,
  ReleaseSummary,
  ReleaseTransitionOrigin,
  StatsSubTab,
} from "../types";

interface StatsPageProps {
  items?: ReleaseSummary[];
  stats: PortfolioStats | null;
  loading: boolean;
  onSelectRelease: (releaseId: number) => void;
  onPrepareTransition?: (origin: ReleaseTransitionOrigin) => void;
  onOpenTriage?: () => void;
  activeSubTab?: StatsSubTab;
  onSelectSubTab?: (sub: StatsSubTab) => void;
  overlayOpen?: boolean;
}

type RangeKey = "30D" | "90D" | "6M" | "ALL";

const TOOLTIP_STYLE = {
  backgroundColor: "#1d1915",
  borderColor: "rgba(242,236,225,0.16)",
  borderRadius: 3,
  fontSize: 12,
  color: "#f2ece1",
};

const FINISH_ORDER = [
  "Liquid-Filled",
  "Picture Disc",
  "Splatter",
  "Marble / Swirl / Galaxy",
  "Translucent / Clear",
  "Solid Colored",
  "Classic Black",
] as const;

const FINISH_COLORS: Record<string, string> = {
  "Liquid-Filled": "#6eb5c0",
  "Picture Disc": "#c49cd8",
  Splatter: "#d98276",
  "Marble / Swirl / Galaxy": "#9b89c4",
  "Translucent / Clear": "#89b4c4",
  "Solid Colored": "#d6a054",
  "Classic Black": "#4a423a",
};

const RARITY_PREVIEW_LIMIT = 5;

function RarityRow({
  item,
  mode,
  onSelectRelease,
  onPrepareTransition,
}: {
  item: RarityItem;
  mode: "rarest" | "demand";
  onSelectRelease: (releaseId: number) => void;
  onPrepareTransition?: (origin: ReleaseTransitionOrigin) => void;
}) {
  return (
    <button
      key={item.release_id}
      type="button"
      data-release-card={item.release_id}
      onClick={(e) => {
        prepareTransitionFromElement(
          e.currentTarget,
          item.release_id,
          onPrepareTransition,
        );
        onSelectRelease(item.release_id);
      }}
      className="flex w-full items-center gap-3 px-1.5 py-2.5 text-left transition hover:bg-surface/60"
    >
      <div
        data-transition-cover
        className="h-10 w-10 shrink-0 overflow-hidden rounded-[1.5px] ring-1 ring-ink/10"
      >
        <div data-transition-cover-media className="h-full w-full">
          <CoverArt
            src={withCoverWidth(item.cover_image, 160)}
            title={item.title}
            className="h-full w-full"
          />
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate font-serif text-[14px] text-ink">{item.title}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-muted">
          {item.pressing_label && <span className="truncate">{item.pressing_label}</span>}
          {item.edition_stamp && (
            <span className="shrink-0 rounded-[2px] border border-accent/35 bg-accent/10 px-1.5 py-px text-[9.5px] text-accent tabular-nums">
              {item.edition_stamp}
            </span>
          )}
          {item.num_for_sale === 0 && (
            <span className="shrink-0 rounded-[2px] border border-[#d98276]/40 bg-[#d98276]/10 px-1.5 py-px text-[9.5px] text-[#d98276]">
              Off-market
            </span>
          )}
        </div>
      </div>
      <div className="shrink-0 text-right font-mono tabular-nums">
        {mode === "rarest" ? (
          <>
            <div className="text-xs font-semibold text-ink">
              {item.have.toLocaleString()} have
            </div>
            <div className="text-[10px] text-muted">
              {item.want.toLocaleString()} want
              {item.display_price !== null ? ` · ${formatUsd(item.display_price)}` : ""}
            </div>
          </>
        ) : (
          <>
            <div
              className={`text-xs font-semibold ${
                item.want_have_ratio > 1 ? "text-[#d98276]" : "text-accent"
              }`}
            >
              {item.want_have_ratio.toFixed(2)}×
            </div>
            <div className="text-[10px] text-muted">
              {item.want.toLocaleString()} / {item.have.toLocaleString()}
            </div>
          </>
        )}
      </div>
    </button>
  );
}

export const StatsPage = memo(function StatsPage({
  items = [],
  stats,
  loading,
  onSelectRelease,
  onPrepareTransition,
  onOpenTriage,
  activeSubTab,
  onSelectSubTab,
  overlayOpen = false,
}: StatsPageProps) {
  const [internalSubTab, setInternalSubTab] = useState<StatsSubTab>("portfolio");
  const currentSubTab = activeSubTab ?? internalSubTab;
  const {
    containerRef: subTabPillRef,
    setItemRef: setSubTabItemRef,
    pill: subTabPill,
  } = useSlidingPill<StatsSubTab>(currentSubTab);
  const selectSubTab = useCallback(
    (sub: StatsSubTab) => {
      if (onSelectSubTab) {
        onSelectSubTab(sub);
      } else {
        setInternalSubTab(sub);
      }
    },
    [onSelectSubTab],
  );

  const [palettes, setPalettes] = useState<CoverPaletteMap>({});
  const [paletteStatus, setPaletteStatus] = useState<"idle" | "loading" | "ready" | "error">(
    "idle",
  );
  const paletteLoadedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (currentSubTab !== "dna" || items.length === 0 || paletteLoadedRef.current) return;
    paletteLoadedRef.current = true;
    setPaletteStatus("loading");
    api
      .getCoverPalettes()
      .then((res) => {
        if (!mountedRef.current) return;
        setPalettes(res.palettes ?? {});
        setPaletteStatus("ready");
      })
      .catch(() => {
        if (!mountedRef.current) return;
        setPaletteStatus("error");
      });
  }, [currentSubTab, items.length]);

  const handleOpenLabRelease = useCallback(
    (el: HTMLElement | null, releaseId: number) => {
      if (el) {
        prepareTransitionFromElement(el, releaseId, onPrepareTransition);
      }
      onSelectRelease(releaseId);
    },
    [onPrepareTransition, onSelectRelease],
  );

  const [range, setRange] = useState<RangeKey>("ALL");
  const {
    containerRef: rangePillRef,
    setItemRef: setRangeItemRef,
    pill: rangePill,
  } = useSlidingPill<RangeKey>(range);
  const [showFallback, setShowFallback] = useState(true);
  const [showRealtime, setShowRealtime] = useState(false);
  const [showCost, setShowCost] = useState(true);
  const [showDiscogsMedian, setShowDiscogsMedian] = useState(true);
  const [confirmedDatesOnly, setConfirmedDatesOnly] = useState(false);
  const [showAllRarest, setShowAllRarest] = useState(false);
  const [showAllDemand, setShowAllDemand] = useState(false);

  const visibleSeries = useMemo(() => {
    if (!stats) return [];
    const s = stats.series;
    if (range === "30D") return s.slice(-30);
    if (range === "90D") return s.slice(-90);
    if (range === "6M") return s.slice(-180);
    return s;
  }, [stats, range]);

  const hasDiscogsMedian = useMemo(
    () => visibleSeries.some((p) => p.discogs_median !== null),
    [visibleSeries],
  );

  const flatlineMeta = useMemo(() => {
    if (!stats?.flatline_start || !stats?.flatline_end || visibleSeries.length === 0) {
      return { inView: false, isCurrentStall: false, x1: undefined, x2: undefined };
    }
    const firstVisible = visibleSeries[0].date;
    const lastVisible = visibleSeries[visibleSeries.length - 1].date;
    const latestDate = stats.series[stats.series.length - 1]?.date ?? null;
    const inView = stats.flatline_end >= firstVisible && stats.flatline_start <= lastVisible;
    const isCurrentStall = Boolean(latestDate && stats.flatline_end === latestDate);
    return {
      inView,
      isCurrentStall,
      x1: stats.flatline_start < firstVisible ? firstVisible : stats.flatline_start,
      x2: stats.flatline_end > lastVisible ? lastVisible : stats.flatline_end,
    };
  }, [stats, visibleSeries]);

  if (loading || !stats) {
    return (
      <div className="py-20 text-center font-serif text-sm italic text-muted">
        Loading portfolio metrics...
      </div>
    );
  }

  const rarestPressings = stats.rarest_pressings ?? [];
  const highestDemand = stats.highest_demand ?? [];
  const hasRaritySection = rarestPressings.length > 0 || highestDemand.length > 0;
  const raritySummary = stats.rarity_summary;
  const visibleRarest = showAllRarest
    ? rarestPressings
    : rarestPressings.slice(0, RARITY_PREVIEW_LIMIT);
  const visibleDemand = showAllDemand
    ? highestDemand
    : highestDemand.slice(0, RARITY_PREVIEW_LIMIT);

  const pressingBreakdown = stats.pressing_breakdown;
  const hasPressingBreakdown = Boolean(
    pressingBreakdown && pressingBreakdown.by_finish.length > 0,
  );
  const orderedFinishes = pressingBreakdown
    ? [...pressingBreakdown.by_finish].sort((a, b) => {
        const ai = FINISH_ORDER.indexOf(a.label as (typeof FINISH_ORDER)[number]);
        const bi = FINISH_ORDER.indexOf(b.label as (typeof FINISH_ORDER)[number]);
        return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
      })
    : [];
  const finishReleaseTotal = pressingBreakdown
    ? pressingBreakdown.colored_count + pressingBreakdown.standard_black_count
    : 0;
  const coloredPct =
    pressingBreakdown && finishReleaseTotal > 0
      ? Math.round((pressingBreakdown.colored_count / finishReleaseTotal) * 100)
      : 0;
  const maxDiscConfigCount = pressingBreakdown
    ? Math.max(1, ...pressingBreakdown.by_disc_config.map((b) => b.count))
    : 1;

  return (
    <div className="space-y-5 pb-12 sm:space-y-8">
      {/* Sub-tab bar */}
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1.5 border-b border-ink/[0.12] sm:gap-4">
        <div
          ref={subTabPillRef}
          role="tablist"
          aria-label="Stats sections"
          className="relative flex items-center gap-4 overflow-x-auto sm:gap-6"
        >
          {subTabPill.width > 0 && (
            <span
              aria-hidden="true"
              data-testid="stats-subtab-pill"
              className="nav-pill-indicator pointer-events-none absolute bottom-0 left-0 h-[2px] bg-accent"
              style={{
                width: `${subTabPill.width}px`,
                transform: `translate3d(${subTabPill.left}px, 0, 0)`,
                transition: subTabPill.ready
                  ? "transform 280ms cubic-bezier(0.32, 0.72, 0, 1), width 280ms cubic-bezier(0.32, 0.72, 0, 1)"
                  : "none",
              }}
            />
          )}
          <button
            ref={setSubTabItemRef("portfolio")}
            type="button"
            role="tab"
            aria-selected={currentSubTab === "portfolio"}
            onClick={() => selectSubTab("portfolio")}
            className={`relative z-10 flex items-center gap-1.5 whitespace-nowrap pb-2 font-mono text-[10.5px] uppercase tracking-[0.05em] transition active:scale-[0.97] sm:pb-2.5 sm:text-[11px] ${
              currentSubTab === "portfolio"
                ? subTabPill.width > 0
                  ? "text-ink"
                  : "border-b-2 border-accent text-ink"
                : "text-muted hover:text-ink"
            }`}
          >
            <Wallet className="hidden h-3.5 w-3.5 text-accent sm:block" />
            <span>Portfolio</span>
          </button>

          <button
            ref={setSubTabItemRef("dna")}
            type="button"
            role="tab"
            aria-selected={currentSubTab === "dna"}
            onClick={() => selectSubTab("dna")}
            className={`relative z-10 flex items-center gap-1.5 whitespace-nowrap pb-2 font-mono text-[10.5px] uppercase tracking-[0.05em] transition active:scale-[0.97] sm:pb-2.5 sm:text-[11px] ${
              currentSubTab === "dna"
                ? subTabPill.width > 0
                  ? "text-ink"
                  : "border-b-2 border-accent text-ink"
                : "text-muted hover:text-ink"
            }`}
          >
            <Palette className="hidden h-3.5 w-3.5 text-accent sm:block" />
            <span>Collector DNA</span>
          </button>
        </div>
        <span className="hidden pb-2.5 font-mono text-[10px] text-dim tabular-nums sm:inline">
          {stats.total_records} records
        </span>
      </div>

      {currentSubTab === "portfolio" && (
        <div role="tabpanel" aria-label="Portfolio" className="space-y-5 sm:space-y-8">
          {/* Flat hairline KPI strip */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-b border-ink/[0.12] pb-4 sm:gap-x-6 sm:gap-y-5 sm:pb-6 lg:grid-cols-4">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.1em] text-dim">
            Total Cost
          </div>
          <div className="mt-0.5 font-serif text-[22px] font-medium text-ink tabular-nums sm:mt-1.5 sm:text-3xl">
            {formatUsd(stats.total_cost_usd)}
          </div>
          <div className="mt-0.5 font-mono text-[9.5px] leading-snug text-muted tabular-nums sm:mt-1 sm:text-[10px]">
            Avg {formatUsd(stats.avg_cost_usd)} · {stats.records_with_purchase}/{stats.total_records} priced
          </div>
        </div>

        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.1em] text-dim">
            Portfolio Value (Fallback)
          </div>
          <div className="mt-0.5 font-serif text-[22px] font-medium text-accent tabular-nums sm:mt-1.5 sm:text-3xl">
            {formatUsd(stats.fallback_value_usd)}
          </div>
          <div className="mt-0.5 font-mono text-[9.5px] leading-snug text-muted tabular-nums sm:mt-1 sm:text-[10px]">
            Real-time listings: {formatUsd(stats.realtime_listings_usd)}
          </div>
        </div>

        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.1em] text-dim">
            Net Gain (Traded)
          </div>
          <div
            className={`mt-0.5 font-serif text-[22px] font-medium tabular-nums sm:mt-1.5 sm:text-3xl ${
              stats.traded_gain_usd >= 0 ? "text-gain" : "text-loss"
            }`}
          >
            {formatUsd(stats.traded_gain_usd, true)}
          </div>
          <div className="mt-0.5 font-mono text-[9.5px] leading-snug text-muted tabular-nums sm:mt-1 sm:text-[10px]">
            {formatPct(stats.traded_gain_pct)} on {formatUsd(stats.traded_cost_usd)} basis
          </div>
        </div>

        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.1em] text-dim">
            Discogs Official Value
          </div>
          <div className="mt-0.5 font-serif text-[22px] font-medium text-ink tabular-nums sm:mt-1.5 sm:text-3xl">
            {stats.discogs_median_usd ? formatUsd(stats.discogs_median_usd) : "Run Sync"}
          </div>
          <div className="mt-0.5 font-mono text-[9.5px] leading-snug text-muted tabular-nums sm:mt-1 sm:text-[10px]">
            {stats.discogs_min_usd !== null && stats.discogs_max_usd !== null
              ? `Min ${formatUsd(stats.discogs_min_usd)} · Max ${formatUsd(stats.discogs_max_usd)}`
              : "Median from /collection/value"}
          </div>
        </div>
      </div>

      {/* Portfolio value over time */}
      <section className="border-b border-ink/[0.12] pb-5 sm:pb-7">
        <div className="mb-2.5 flex flex-wrap items-end justify-between gap-2 sm:mb-4 sm:gap-3">
          <div>
            <h2 className="font-serif text-lg font-medium text-ink sm:text-xl">
              Portfolio Value Over Time
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-muted">
              {stats.series.length} daily snapshots (ignores junk listings ≤ $
              {stats.price_floor_usd.toFixed(2)})
            </p>
          </div>
          <div
            ref={rangePillRef}
            className="relative flex items-center gap-4 border-b border-ink/[0.12] font-mono text-[11px]"
          >
            {rangePill.width > 0 && (
              <span
                aria-hidden="true"
                data-testid="stats-range-pill"
                className="nav-pill-indicator pointer-events-none absolute bottom-0 left-0 h-[2px] bg-accent"
                style={{
                  width: `${rangePill.width}px`,
                  transform: `translate3d(${rangePill.left}px, 0, 0)`,
                  transition: rangePill.ready
                    ? "transform 280ms cubic-bezier(0.32, 0.72, 0, 1), width 280ms cubic-bezier(0.32, 0.72, 0, 1)"
                    : "none",
                }}
              />
            )}
            {(["30D", "90D", "6M", "ALL"] as RangeKey[]).map((k) => (
              <button
                key={k}
                ref={setRangeItemRef(k)}
                type="button"
                onClick={() => setRange(k)}
                className={`relative z-10 pb-1.5 uppercase tracking-[0.06em] transition active:scale-[0.96] ${
                  range === k
                    ? rangePill.width > 0
                      ? "text-ink"
                      : "border-b-2 border-accent text-ink"
                    : "text-muted hover:text-ink"
                }`}
              >
                {k}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-3 flex flex-nowrap items-center gap-1.5 overflow-x-auto font-mono text-[10px] uppercase tracking-[0.05em] sm:mb-4 sm:flex-wrap sm:gap-2">
          <button
            type="button"
            onClick={() => setShowFallback((v) => !v)}
            className={`shrink-0 whitespace-nowrap rounded-[2px] border px-2 py-0.5 transition sm:px-2.5 sm:py-1 ${
              showFallback
                ? "border-accent/55 bg-accent/10 text-accent"
                : "border-ink/[0.14] text-dim hover:text-muted"
            }`}
          >
            Fallback Value
          </button>
          <button
            type="button"
            onClick={() => setShowRealtime((v) => !v)}
            className={`shrink-0 whitespace-nowrap rounded-[2px] border px-2 py-0.5 transition sm:px-2.5 sm:py-1 ${
              showRealtime
                ? "border-[#89b4c4]/55 bg-[#89b4c4]/10 text-[#89b4c4]"
                : "border-ink/[0.14] text-dim hover:text-muted"
            }`}
          >
            Real-Time Listings
          </button>
          <button
            type="button"
            onClick={() => setShowCost((v) => !v)}
            className={`shrink-0 whitespace-nowrap rounded-[2px] border px-2 py-0.5 transition sm:px-2.5 sm:py-1 ${
              showCost
                ? "border-gain/55 bg-gain/10 text-gain"
                : "border-ink/[0.14] text-dim hover:text-muted"
            }`}
          >
            Cost Basis
          </button>
          {hasDiscogsMedian && (
            <button
              type="button"
              onClick={() => setShowDiscogsMedian((v) => !v)}
              className={`shrink-0 whitespace-nowrap rounded-[2px] border px-2 py-0.5 transition sm:px-2.5 sm:py-1 ${
                showDiscogsMedian
                  ? "border-[#c49cd8]/55 bg-[#c49cd8]/10 text-[#c49cd8]"
                  : "border-ink/[0.14] text-dim hover:text-muted"
              }`}
            >
              Discogs Median
            </button>
          )}
        </div>

        {stats.flatline_start && stats.flatline_end && flatlineMeta.inView && (
          <div className="mb-3 flex items-center gap-2.5 border-l-2 border-accent bg-surface/60 px-3 py-2 text-[11px] text-muted sm:mb-4 sm:px-3.5 sm:py-2.5 sm:text-xs">
            <Info
              className={`h-3.5 w-3.5 shrink-0 ${
                flatlineMeta.isCurrentStall ? "text-accent" : "text-dim"
              }`}
            />
            {flatlineMeta.isCurrentStall ? (
              <span>
                Market prices have remained unchanged from{" "}
                <span className="font-mono text-ink">{stats.flatline_start}</span> to{" "}
                <span className="font-mono text-ink">{stats.flatline_end}</span>. Run{" "}
                <strong className="text-accent">Refresh All Prices</strong> in Settings to record
                live snapshots.
              </span>
            ) : (
              <span>
                Historical note: recorded market snapshots were unchanged from{" "}
                <span className="font-mono text-ink/90">{stats.flatline_start}</span> to{" "}
                <span className="font-mono text-ink/90">{stats.flatline_end}</span> (shaded).
              </span>
            )}
          </div>
        )}

        <div className="h-80 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={visibleSeries} margin={{ top: 10, right: 16, left: 4, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#2b241d" />
              <XAxis
                dataKey="date"
                tick={{ fill: "#8e8273", fontSize: 11 }}
                tickFormatter={(v) => String(v).slice(5)}
                minTickGap={30}
                stroke="#3a3229"
              />
              <YAxis
                tick={{ fill: "#8e8273", fontSize: 11 }}
                tickFormatter={(v) => `$${(v / 1000).toFixed(1)}k`}
                width={52}
                domain={["auto", "auto"]}
                stroke="#3a3229"
              />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                itemStyle={{ color: "#f2ece1" }}
                labelStyle={{ color: "#a39686", fontFamily: "JetBrains Mono, monospace", fontSize: 11 }}
                formatter={(val: number, name: string) => [formatUsd(val), name]}
              />
              {flatlineMeta.inView && flatlineMeta.x1 && flatlineMeta.x2 && (
                <ReferenceArea
                  x1={flatlineMeta.x1}
                  x2={flatlineMeta.x2}
                  fill="#a39686"
                  fillOpacity={0.07}
                />
              )}
              {showFallback && (
                <Line
                  type="monotone"
                  dataKey="fallback_value"
                  name="Fallback Value"
                  stroke="#d6a054"
                  strokeWidth={2.25}
                  dot={false}
                />
              )}
              {showRealtime && (
                <Line
                  type="monotone"
                  dataKey="realtime_value"
                  name="Real-Time Listings"
                  stroke="#89b4c4"
                  strokeWidth={2}
                  dot={false}
                />
              )}
              {showCost && (
                <Line
                  type="monotone"
                  dataKey="cost_basis"
                  name="Cost Basis"
                  stroke="#85c299"
                  strokeWidth={1.75}
                  strokeDasharray="5 5"
                  dot={false}
                />
              )}
              {showDiscogsMedian && hasDiscogsMedian && (
                <Line
                  type="monotone"
                  dataKey="discogs_median"
                  name="Discogs Median"
                  stroke="#c49cd8"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Winners & Losers */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <section>
          <h3 className="mb-3 flex items-center gap-2 border-b border-ink/[0.12] pb-2 font-serif text-base font-medium text-ink">
            <TrendingUp className="h-4 w-4 text-gain" />
            Top Winners
          </h3>
          <div className="divide-y divide-ink/[0.08]">
            {stats.winners.map((w) => (
              <button
                key={w.release_id}
                type="button"
                data-release-card={w.release_id}
                onClick={(e) => {
                  prepareTransitionFromElement(
                    e.currentTarget,
                    w.release_id,
                    onPrepareTransition,
                  );
                  onSelectRelease(w.release_id);
                }}
                className="flex w-full items-center gap-3 px-1.5 py-2.5 text-left transition hover:bg-surface/60"
              >
                <div
                  data-transition-cover
                  className="h-10 w-10 shrink-0 overflow-hidden rounded-[1.5px] ring-1 ring-ink/10"
                >
                  <div data-transition-cover-media className="h-full w-full">
                    <CoverArt
                      src={withCoverWidth(w.cover_image, 160)}
                      title={w.title}
                      className="h-full w-full"
                    />
                  </div>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-serif text-[14px] text-ink">{w.title}</div>
                  <div className="font-mono text-[10px] text-muted tabular-nums">
                    Paid {formatUsd(w.paid)} → {formatUsd(w.current)}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-xs font-semibold text-gain">
                    {formatUsd(w.gain_usd, true)}
                  </div>
                  <div className="text-[10px] text-gain/80">{formatPct(w.gain_pct)}</div>
                </div>
              </button>
            ))}
          </div>
        </section>

        <section>
          <h3 className="mb-3 flex items-center gap-2 border-b border-ink/[0.12] pb-2 font-serif text-base font-medium text-ink">
            <TrendingDown className="h-4 w-4 text-loss" />
            Top Losers
          </h3>
          <div className="divide-y divide-ink/[0.08]">
            {stats.losers.map((l) => (
              <button
                key={l.release_id}
                type="button"
                data-release-card={l.release_id}
                onClick={(e) => {
                  prepareTransitionFromElement(
                    e.currentTarget,
                    l.release_id,
                    onPrepareTransition,
                  );
                  onSelectRelease(l.release_id);
                }}
                className="flex w-full items-center gap-3 px-1.5 py-2.5 text-left transition hover:bg-surface/60"
              >
                <div
                  data-transition-cover
                  className="h-10 w-10 shrink-0 overflow-hidden rounded-[1.5px] ring-1 ring-ink/10"
                >
                  <div data-transition-cover-media className="h-full w-full">
                    <CoverArt
                      src={withCoverWidth(l.cover_image, 160)}
                      title={l.title}
                      className="h-full w-full"
                    />
                  </div>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-serif text-[14px] text-ink">{l.title}</div>
                  <div className="font-mono text-[10px] text-muted tabular-nums">
                    Paid {formatUsd(l.paid)} → {formatUsd(l.current)}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div
                    className={`text-xs font-semibold ${
                      l.gain_usd >= 0 ? "text-gain" : "text-loss"
                    }`}
                  >
                    {formatUsd(l.gain_usd, true)}
                  </div>
                  <div
                    className={`text-[10px] ${
                      l.gain_usd >= 0 ? "text-gain/80" : "text-loss/80"
                    }`}
                  >
                    {formatPct(l.gain_pct)}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Spend by Retailer & Acquisitions by Month */}
      <div className="grid grid-cols-1 gap-8 border-t border-ink/[0.12] pt-6 lg:grid-cols-2">
        <section>
          <h3 className="mb-3 font-serif text-base font-medium text-ink">Spend by Retailer (USD)</h3>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.by_retailer} layout="vertical" margin={{ left: 16, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#2b241d" horizontal={false} />
                <XAxis
                  type="number"
                  tick={{ fill: "#8e8273", fontSize: 10 }}
                  tickFormatter={(v) => `$${v}`}
                  stroke="#3a3229"
                />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={126}
                  tick={{ fill: "#a39686", fontSize: 11 }}
                  stroke="#3a3229"
                />
                <Tooltip
                  contentStyle={TOOLTIP_STYLE}
                  itemStyle={{ color: "#f2ece1" }}
                  labelStyle={{ color: "#a39686" }}
                  formatter={(v: number) => [formatUsd(v), "Spend"]}
                />
                <Bar dataKey="spend_usd" name="Spend" fill="#89b4c4" radius={[0, 2, 2, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-serif text-base font-medium text-ink">
              Acquisitions &amp; Spend by Month
            </h3>
            <div className="flex rounded-[2px] border border-ink/[0.14] bg-canvas-deep p-0.5 font-mono text-[10px]">
              <button
                type="button"
                onClick={() => setConfirmedDatesOnly(false)}
                className={`rounded-[2px] px-2 py-1 transition ${
                  !confirmedDatesOnly
                    ? "bg-accent font-semibold text-canvas"
                    : "text-muted hover:text-ink"
                }`}
              >
                All (w/ fallback)
              </button>
              <button
                type="button"
                onClick={() => setConfirmedDatesOnly(true)}
                className={`rounded-[2px] px-2 py-1 transition ${
                  confirmedDatesOnly
                    ? "bg-accent font-semibold text-canvas"
                    : "text-muted hover:text-ink"
                }`}
              >
                Confirmed dates
              </button>
            </div>
          </div>
          {stats.records_missing_purchase_date > 0 && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-l-2 border-accent bg-surface/60 px-3 py-2 text-[11px] text-muted">
              <span className="flex items-center gap-1.5">
                <Info className="h-3.5 w-3.5 shrink-0 text-accent" />
                {stats.records_missing_purchase_date} purchase
                {stats.records_missing_purchase_date === 1 ? " is" : "s are"} missing a purchase
                date (using Discogs added date).
              </span>
              {onOpenTriage && (
                <button
                  type="button"
                  onClick={onOpenTriage}
                  className="shrink-0 font-mono text-[10px] font-semibold uppercase tracking-[0.04em] text-accent underline-offset-2 hover:underline"
                >
                  Triage dates →
                </button>
              )}
            </div>
          )}
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={
                  confirmedDatesOnly
                    ? stats.acquisitions_confirmed_by_month
                    : stats.acquisitions_by_month
                }
                margin={{ left: 0, right: 8 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#2b241d" vertical={false} />
                <XAxis
                  dataKey="month"
                  tick={{ fill: "#8e8273", fontSize: 10 }}
                  minTickGap={20}
                  stroke="#3a3229"
                />
                <YAxis
                  yAxisId="left"
                  tick={{ fill: "#8e8273", fontSize: 10 }}
                  tickFormatter={(v) => `$${v}`}
                  stroke="#3a3229"
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fill: "#8e8273", fontSize: 10 }}
                  allowDecimals={false}
                  stroke="#3a3229"
                />
                <Tooltip
                  contentStyle={TOOLTIP_STYLE}
                  itemStyle={{ color: "#f2ece1" }}
                  labelStyle={{ color: "#a39686" }}
                />
                <Legend wrapperStyle={{ fontSize: 11, color: "#a39686" }} />
                <Bar
                  yAxisId="left"
                  dataKey="spend_usd"
                  name="Spend (USD)"
                  fill="#d6a054"
                  radius={[2, 2, 0, 0]}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="count"
                  name="Records Added"
                  stroke="#c49cd8"
                  strokeWidth={2}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>
        </div>
      )}

      {currentSubTab === "dna" && (
        <div role="tabpanel" aria-label="Collector DNA" className="space-y-6 sm:space-y-8">
          {items.length > 0 && (
            <>
              <ColorSpectrumLab
                items={items}
                palettes={palettes}
                paletteStatus={paletteStatus === "ready" || paletteStatus === "error" ? paletteStatus : "loading"}
                onOpenRelease={handleOpenLabRelease}
              />

              <PhysicsPressingCrate
                items={items}
                onOpenRelease={handleOpenLabRelease}
                paused={overlayOpen}
              />
            </>
          )}

          {/* Rarity & Demand Insights */}
          {hasRaritySection && (
            <section className="space-y-5 border-t border-ink/[0.12] pt-6">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 className="font-serif text-lg font-medium text-ink sm:text-xl">
                    Rarity &amp; Demand Insights
                  </h2>
                  {raritySummary && (
                    <p className="mt-0.5 font-mono text-[11px] text-muted">
                      {raritySummary.tracked_count} releases with Discogs community counts
                    </p>
                  )}
                </div>
              </div>

              {raritySummary && (
                <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-b border-ink/[0.12] pb-4 sm:gap-x-6 lg:grid-cols-4">
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-[0.1em] text-dim">
                      Median Owners
                    </div>
                    <div className="mt-0.5 font-serif text-xl font-medium text-ink tabular-nums sm:text-2xl">
                      {raritySummary.median_have.toLocaleString()}
                    </div>
                    <div className="mt-0.5 font-mono text-[9.5px] text-muted sm:text-[10px]">
                      Discogs have count
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-[0.1em] text-dim">
                      High Demand (&gt;1×)
                    </div>
                    <div className="mt-0.5 font-serif text-xl font-medium text-[#d98276] tabular-nums sm:text-2xl">
                      {raritySummary.high_demand_count.toLocaleString()}
                    </div>
                    <div className="mt-0.5 font-mono text-[9.5px] text-muted sm:text-[10px]">
                      Want exceeds have
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-[0.1em] text-dim">
                      Off-Market (0 Listed)
                    </div>
                    <div className="mt-0.5 font-serif text-xl font-medium text-accent tabular-nums sm:text-2xl">
                      {raritySummary.off_market_count.toLocaleString()}
                    </div>
                    <div className="mt-0.5 font-mono text-[9.5px] text-muted sm:text-[10px]">
                      0 copies for sale
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-[0.1em] text-dim">
                      Numbered Editions
                    </div>
                    <div className="mt-0.5 font-serif text-xl font-medium text-ink tabular-nums sm:text-2xl">
                      {raritySummary.numbered_count.toLocaleString()}
                    </div>
                    <div className="mt-0.5 font-mono text-[9.5px] text-muted sm:text-[10px]">
                      Tracked or format-tagged
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
                {rarestPressings.length > 0 && (
                  <div>
                    <div className="mb-3 flex items-center justify-between gap-2 border-b border-ink/[0.12] pb-2">
                      <h3 className="flex items-center gap-2 font-serif text-base font-medium text-ink">
                        <Gem className="h-4 w-4 text-[#89b4c4]" />
                        Rarest Pressings Owned
                      </h3>
                      {rarestPressings.length > RARITY_PREVIEW_LIMIT && (
                        <button
                          type="button"
                          onClick={() => setShowAllRarest((v) => !v)}
                          className="font-mono text-[10px] uppercase tracking-[0.06em] text-accent underline-offset-2 hover:underline"
                        >
                          {showAllRarest
                            ? "Show less"
                            : `Show all (${rarestPressings.length})`}
                        </button>
                      )}
                    </div>
                    <div className="divide-y divide-ink/[0.08]">
                      {visibleRarest.map((item) => (
                        <RarityRow
                          key={item.release_id}
                          item={item}
                          mode="rarest"
                          onSelectRelease={onSelectRelease}
                          onPrepareTransition={onPrepareTransition}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {highestDemand.length > 0 && (
                  <div>
                    <div className="mb-3 flex items-center justify-between gap-2 border-b border-ink/[0.12] pb-2">
                      <h3 className="flex items-center gap-2 font-serif text-base font-medium text-ink">
                        <Flame className="h-4 w-4 text-[#d98276]" />
                        Highest Demand (Want / Have)
                      </h3>
                      {highestDemand.length > RARITY_PREVIEW_LIMIT && (
                        <button
                          type="button"
                          onClick={() => setShowAllDemand((v) => !v)}
                          className="font-mono text-[10px] uppercase tracking-[0.06em] text-accent underline-offset-2 hover:underline"
                        >
                          {showAllDemand
                            ? "Show less"
                            : `Show all (${highestDemand.length})`}
                        </button>
                      )}
                    </div>
                    <div className="divide-y divide-ink/[0.08]">
                      {visibleDemand.map((item) => (
                        <RarityRow
                          key={item.release_id}
                          item={item}
                          mode="demand"
                          onSelectRelease={onSelectRelease}
                          onPrepareTransition={onPrepareTransition}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Pressing & Variant Breakdowns */}
          {hasPressingBreakdown && pressingBreakdown ? (
            <section className="space-y-6 border-t border-ink/[0.12] pt-6">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 className="font-serif text-lg font-medium text-ink sm:text-xl">
                    Pressing &amp; Variant Breakdowns
                  </h2>
                  <p className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
                    {pressingBreakdown.total_discs.toLocaleString()} total discs ·{" "}
                    {coloredPct}% colored ({pressingBreakdown.colored_count}/
                    {finishReleaseTotal})
                  </p>
                </div>
                <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-dim tabular-nums">
                  {pressingBreakdown.standard_black_count} classic black
                </span>
              </div>

              {/* Vinyl Finish Mix bar + legend */}
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="font-serif text-base font-medium text-ink">
                    Vinyl Finish Mix
                  </h3>
                  <span className="font-mono text-[10px] text-dim tabular-nums">
                    {finishReleaseTotal} releases
                  </span>
                </div>
                <div
                  className="flex h-4 w-full overflow-hidden rounded-[2px] border border-ink/[0.12] bg-canvas-deep"
                  role="img"
                  aria-label="Vinyl finish mix bar"
                >
                  {orderedFinishes.map((bucket) => {
                    const widthPct =
                      finishReleaseTotal > 0
                        ? (bucket.count / finishReleaseTotal) * 100
                        : 0;
                    const color = FINISH_COLORS[bucket.label] ?? "#4a423a";
                    return (
                      <div
                        key={bucket.label}
                        style={{ width: `${widthPct}%`, backgroundColor: color }}
                        title={`${bucket.label}: ${bucket.count} (${bucket.pct.toFixed(1)}%)`}
                        className="h-full border-r border-canvas/50 last:border-r-0"
                      />
                    );
                  })}
                </div>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
                  {orderedFinishes.map((bucket) => {
                    const color = FINISH_COLORS[bucket.label] ?? "#4a423a";
                    return (
                      <div
                        key={bucket.label}
                        className="flex items-center gap-1.5 text-xs text-ink/90"
                      >
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-[1px] ring-1 ring-ink/15"
                          style={{ backgroundColor: color }}
                          aria-hidden="true"
                        />
                        <span>{bucket.label}</span>
                        <span className="font-mono text-[10px] text-muted tabular-nums">
                          {bucket.count} ({bucket.pct.toFixed(1)}%)
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
                {/* Disc Configurations */}
                {pressingBreakdown.by_disc_config.length > 0 && (
                  <div>
                    <h3 className="mb-3 font-serif text-base font-medium text-ink">
                      Disc Configurations
                    </h3>
                    <div className="space-y-2.5">
                      {pressingBreakdown.by_disc_config.map((bucket) => {
                        const barPct = (bucket.count / maxDiscConfigCount) * 100;
                        return (
                          <div key={bucket.label} className="flex items-center gap-3">
                            <span className="w-20 shrink-0 font-mono text-[11px] text-ink/90">
                              {bucket.label}
                            </span>
                            <div className="h-2.5 flex-1 overflow-hidden rounded-[1px] bg-canvas-deep">
                              <div
                                className="h-full rounded-[1px] bg-accent"
                                style={{ width: `${barPct}%` }}
                              />
                            </div>
                            <span className="w-20 shrink-0 text-right font-mono text-[10px] text-muted tabular-nums">
                              {bucket.count} ({bucket.pct.toFixed(0)}%)
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Collector Traits */}
                {pressingBreakdown.by_edition_trait.length > 0 && (
                  <div>
                    <h3 className="mb-3 font-serif text-base font-medium text-ink">
                      Collector Traits
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {pressingBreakdown.by_edition_trait.map((trait) => (
                        <div
                          key={trait.label}
                          className="flex items-center gap-2 rounded-[2px] border border-ink/[0.12] bg-canvas-deep/70 px-2.5 py-1 text-xs"
                        >
                          <span className="text-ink/90">{trait.label}</span>
                          <span className="font-mono text-[10px] font-semibold text-accent tabular-nums">
                            {trait.count}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>
          ) : (
            <section className="border-t border-ink/[0.12] pt-6">
              <h3 className="mb-3 font-serif text-base font-medium text-ink">
                Formats &amp; Editions
              </h3>
              <div className="flex flex-wrap gap-2">
                {stats.by_format.map((f) => (
                  <div
                    key={f.label}
                    className="flex items-center gap-2 rounded-[2px] border border-ink/[0.12] bg-canvas-deep/70 px-2.5 py-1 text-xs"
                  >
                    <span className="text-ink/90">{f.label}</span>
                    <span className="font-mono text-[10px] font-semibold text-accent tabular-nums">
                      {f.count}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Top Styles & Release Year Distribution */}
          <div className="grid grid-cols-1 gap-8 border-t border-ink/[0.12] pt-6 lg:grid-cols-2">
            <section>
              <h3 className="mb-3 font-serif text-base font-medium text-ink">Top Styles</h3>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.by_style} layout="vertical" margin={{ left: 16, right: 16 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#2b241d" horizontal={false} />
                    <XAxis type="number" tick={{ fill: "#8e8273", fontSize: 10 }} stroke="#3a3229" />
                    <YAxis
                      type="category"
                      dataKey="label"
                      width={118}
                      tick={{ fill: "#a39686", fontSize: 11 }}
                      stroke="#3a3229"
                    />
                    <Tooltip
                      contentStyle={TOOLTIP_STYLE}
                      itemStyle={{ color: "#f2ece1" }}
                      labelStyle={{ color: "#a39686" }}
                    />
                    <Bar dataKey="count" name="Records" fill="#d6a054" radius={[0, 2, 2, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section>
              <h3 className="mb-3 font-serif text-base font-medium text-ink">
                Release Year Distribution
              </h3>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.by_year} margin={{ left: 0, right: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#2b241d" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: "#8e8273", fontSize: 10 }}
                      minTickGap={16}
                      stroke="#3a3229"
                    />
                    <YAxis
                      tick={{ fill: "#8e8273", fontSize: 10 }}
                      allowDecimals={false}
                      stroke="#3a3229"
                    />
                    <Tooltip
                      contentStyle={TOOLTIP_STYLE}
                      itemStyle={{ color: "#f2ece1" }}
                      labelStyle={{ color: "#a39686" }}
                    />
                    <Bar dataKey="count" name="Records" fill="#85c299" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          {/* Genres */}
          {stats.by_genre.length > 0 && (
            <section className="border-t border-ink/[0.12] pt-5">
              <h3 className="mb-3 font-serif text-base font-medium text-ink">Genres</h3>
              <div className="flex flex-wrap gap-2">
                {stats.by_genre.map((g) => (
                  <div
                    key={g.label}
                    className="flex items-center gap-2 rounded-[2px] border border-ink/[0.12] bg-canvas-deep/70 px-2.5 py-1 text-xs"
                  >
                    <span className="text-ink/90">{g.label}</span>
                    <span className="font-mono text-[10px] font-semibold text-[#89b4c4] tabular-nums">
                      {g.count}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
});
