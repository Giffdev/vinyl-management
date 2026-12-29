import { useMemo, useState } from "react";
import {
  computeShelfFacts,
  KALLAX_CUBE_CM,
  type FactBucket,
  type ShelfFactsItem,
} from "../lib/shelfFacts";

type FactsView = "physical" | "exact";

const MEDIA_SPLIT_COLORS: Record<string, string> = {
  Anime: "#c49cd8",
  Game: "#99dd85",
  Movie: "#d98276",
  TV: "#89b4c4",
  Other: "#d6a054",
  Untagged: "#4a423a",
};

const CM_PER_FOOT = 30.48;
const LBS_PER_KG = 2.20462;

function formatWidth(cm: number): string {
  return cm >= 100 ? `${(cm / 100).toFixed(1)} m` : `${Math.round(cm)} cm`;
}

function Fact({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div>
      <div className="font-mono text-[10px] uppercase tracking-[0.1em] text-dim">{label}</div>
      <div className="mt-0.5 font-serif text-xl font-medium text-ink tabular-nums sm:text-2xl">
        {value}
      </div>
      {detail && (
        <div className="mt-0.5 font-mono text-[9.5px] text-muted sm:text-[10px]">{detail}</div>
      )}
    </div>
  );
}

function TopList({ title, buckets }: { title: string; buckets: FactBucket[] }) {
  if (buckets.length === 0) return null;
  return (
    <div>
      <h3 className="mb-2 font-serif text-base font-medium text-ink">{title}</h3>
      <ol className="divide-y divide-ink/[0.08]">
        {buckets.map((b) => (
          <li key={b.label} className="flex items-baseline justify-between gap-3 py-1.5 text-xs">
            <span className="truncate text-ink/90">{b.label}</span>
            <span className="shrink-0 font-mono text-[10px] font-semibold text-accent tabular-nums">
              {b.count}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Human-scale facts about the records: physical estimates, or exact counts and splits. */
export function ShelfFactsStrip({ items }: { items: ShelfFactsItem[] }) {
  const [view, setView] = useState<FactsView>("physical");
  const facts = useMemo(() => computeShelfFacts(items), [items]);
  if (facts.records === 0) return null;

  const tagged = facts.media_split.some((b) => b.label !== "Untagged");
  const views: Array<[FactsView, string]> = [
    ["physical", "Physical Estimates"],
    ["exact", "Exact Counts"],
  ];

  return (
    <section aria-label="Shelf facts" className="space-y-5 border-t border-ink/[0.12] pt-6">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div>
          <h2 className="font-serif text-lg font-medium text-ink sm:text-xl">Shelf Facts</h2>
          <p className="mt-0.5 font-mono text-[11px] text-muted">
            {view === "physical"
              ? "How much room and muscle the records take"
              : "Exact counts across the records"}
          </p>
        </div>
        <div
          role="radiogroup"
          aria-label="Shelf facts view"
          className="flex items-center gap-4 font-mono text-[11px]"
        >
          {views.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={view === key}
              onClick={() => setView(key)}
              className={`border-b-2 pb-1 uppercase tracking-[0.06em] transition active:scale-[0.96] ${
                view === key
                  ? "border-accent text-ink"
                  : "border-transparent text-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {view === "physical" ? (
        <>
          <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-3">
            <Fact
              label="Shelf Width"
              value={formatWidth(facts.shelf_width_cm)}
              detail={`${(facts.shelf_width_cm / CM_PER_FOOT).toFixed(1)} ft of spines`}
            />
            <Fact
              label="Kallax Cubes"
              value={facts.kallax_cubes.toFixed(1)}
              detail={`${KALLAX_CUBE_CM} cm cubes, filled end to end`}
            />
            <Fact
              label="Crate Weight"
              value={`${facts.weight_kg.toFixed(1)} kg`}
              detail={`${(facts.weight_kg * LBS_PER_KG).toFixed(1)} lbs`}
            />
          </div>
          <p className="font-mono text-[10px] text-dim">
            Estimates assume 140g discs unless marked 180g or 200g, and count jackets (single,
            gatefold or trifold), inner and outer sleeves, and box sets.
          </p>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-6">
            <Fact label="Records" value={facts.records.toLocaleString()} />
            <Fact label="Discs" value={facts.discs.toLocaleString()} />
            <Fact label="Colored" value={`${facts.colored_pct}%`} />
            <Fact label="Tracks" value={facts.tracks.toLocaleString()} />
            <Fact label="Numbered" value={facts.numbered.toLocaleString()} />
            {facts.off_market !== null && (
              <Fact label="Off-Market" value={facts.off_market.toLocaleString()} />
            )}
          </div>

          {tagged && (
            <div>
              <h3 className="mb-2 font-serif text-base font-medium text-ink">Media Split</h3>
              <div
                className="flex h-4 w-full overflow-hidden rounded-[2px] border border-ink/[0.12] bg-canvas-deep"
                role="img"
                aria-label="Media split bar"
              >
                {facts.media_split.map((b) => (
                  <div
                    key={b.label}
                    style={{
                      width: `${(b.count / facts.records) * 100}%`,
                      backgroundColor: MEDIA_SPLIT_COLORS[b.label],
                    }}
                    title={`${b.label}: ${b.count}`}
                    className="h-full border-r border-canvas/50 last:border-r-0"
                  />
                ))}
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
                {facts.media_split.map((b) => (
                  <div key={b.label} className="flex items-center gap-1.5 text-xs text-ink/90">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 shrink-0 rounded-[1px] ring-1 ring-ink/15"
                      style={{ backgroundColor: MEDIA_SPLIT_COLORS[b.label] }}
                    />
                    <span>{b.label}</span>
                    <span className="font-mono text-[10px] text-muted tabular-nums">{b.count}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
            <TopList title="Top Franchises" buckets={facts.top_franchises} />
            <TopList title="Top Labels" buckets={facts.top_labels} />
          </div>
        </>
      )}
    </section>
  );
}
