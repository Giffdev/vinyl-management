import {
  MEDIA_COLORS,
  PRESSING_FINISH_COLORS,
  PRESSING_FINISH_ORDER,
  type MediaBreakdown,
  type PublicPressingBreakdown,
  type PublicPressingBucket,
} from "../lib/pressingBreakdown";

interface PressingBreakdownSectionProps {
  breakdown: PublicPressingBreakdown;
}

export function PressingBreakdownSection({ breakdown }: PressingBreakdownSectionProps) {
  const orderedFinishes = [...breakdown.by_finish].sort((a, b) => {
    const ai = PRESSING_FINISH_ORDER.indexOf(
      a.label as (typeof PRESSING_FINISH_ORDER)[number],
    );
    const bi = PRESSING_FINISH_ORDER.indexOf(
      b.label as (typeof PRESSING_FINISH_ORDER)[number],
    );
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
  const finishReleaseTotal = breakdown.colored_count + breakdown.standard_black_count;
  const coloredPct =
    finishReleaseTotal > 0 ? Math.round((breakdown.colored_count / finishReleaseTotal) * 100) : 0;

  return (
    <section className="space-y-6 border-t border-ink/[0.12] pt-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="font-serif text-lg font-medium text-ink sm:text-xl">
            Pressing &amp; Variant Breakdowns
          </h2>
          <p className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
            {breakdown.total_discs.toLocaleString()} total discs · {coloredPct}% colored (
            {breakdown.colored_count}/{finishReleaseTotal})
          </p>
        </div>
        <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-dim tabular-nums">
          {breakdown.standard_black_count} classic black
        </span>
      </div>

      <MixBar
        title="Vinyl Finish Mix"
        ariaLabel="Vinyl finish mix bar"
        total={finishReleaseTotal}
        buckets={orderedFinishes}
        colors={PRESSING_FINISH_COLORS}
      />

      <DiscConfigAndTraits
        byDiscConfig={breakdown.by_disc_config}
        byEditionTrait={breakdown.by_edition_trait}
      />
    </section>
  );
}

/** Collector DNA breakdown for CD, cassette and mixed-media views, where vinyl finishes don't apply. */
export function MediaBreakdownSection({ breakdown }: { breakdown: MediaBreakdown }) {
  return (
    <section className="space-y-6 border-t border-ink/[0.12] pt-6">
      <div>
        <h2 className="font-serif text-lg font-medium text-ink sm:text-xl">
          Format &amp; Edition Breakdowns
        </h2>
        <p className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
          {breakdown.total_releases.toLocaleString()}{" "}
          {breakdown.total_releases === 1 ? "release" : "releases"} · {breakdown.units.join(" · ")}
        </p>
      </div>

      {breakdown.by_medium.length > 1 && (
        <MixBar
          title="Media Mix"
          ariaLabel="Media mix bar"
          total={breakdown.total_releases}
          buckets={breakdown.by_medium}
          colors={MEDIA_COLORS}
        />
      )}

      <DiscConfigAndTraits
        byDiscConfig={breakdown.by_disc_config}
        byEditionTrait={breakdown.by_edition_trait}
      />
    </section>
  );
}

function MixBar({
  title,
  ariaLabel,
  total,
  buckets,
  colors,
}: {
  title: string;
  ariaLabel: string;
  total: number;
  buckets: PublicPressingBucket[];
  colors: Record<string, string>;
}) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="font-serif text-base font-medium text-ink">{title}</h3>
        <span className="font-mono text-[10px] text-dim tabular-nums">{total} releases</span>
      </div>
      <div
        className="flex h-4 w-full overflow-hidden rounded-[2px] border border-ink/[0.12] bg-canvas-deep"
        role="img"
        aria-label={ariaLabel}
      >
        {buckets.map((bucket) => {
          const widthPct = total > 0 ? (bucket.count / total) * 100 : 0;
          const color = colors[bucket.label] ?? "#4a423a";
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
        {buckets.map((bucket) => {
          const color = colors[bucket.label] ?? "#4a423a";
          return (
            <div key={bucket.label} className="flex items-center gap-1.5 text-xs text-ink/90">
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
  );
}

function DiscConfigAndTraits({
  byDiscConfig,
  byEditionTrait,
}: {
  byDiscConfig: PublicPressingBucket[];
  byEditionTrait: PublicPressingBucket[];
}) {
  const maxDiscConfigCount = Math.max(1, ...byDiscConfig.map((b) => b.count));
  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
      {/* Disc Configurations */}
      {byDiscConfig.length > 0 && (
        <div>
          <h3 className="mb-3 font-serif text-base font-medium text-ink">Disc Configurations</h3>
          <div className="space-y-2.5">
            {byDiscConfig.map((bucket) => {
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
      {byEditionTrait.length > 0 && (
        <div>
          <h3 className="mb-3 font-serif text-base font-medium text-ink">Collector Traits</h3>
          <div className="flex flex-wrap gap-2">
            {byEditionTrait.map((trait) => (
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
  );
}

/** Vinyl / CD / Cassette / All picker for Collector DNA; hidden when only one medium is present. */
export function DnaMediaFilter({
  scopes,
  value,
  onChange,
}: {
  scopes: string[];
  value: string;
  onChange: (scope: string) => void;
}) {
  if (scopes.length < 2) return null;
  return (
    <div
      role="radiogroup"
      aria-label="Collector DNA media"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px]"
    >
      {scopes.map((scope) => (
        <button
          key={scope}
          type="button"
          role="radio"
          aria-checked={value === scope}
          onClick={() => onChange(scope)}
          className={`border-b-2 pb-1 uppercase tracking-[0.06em] transition active:scale-[0.96] ${
            value === scope
              ? "border-accent text-ink"
              : "border-transparent text-muted hover:text-ink"
          }`}
        >
          {scope}
        </button>
      ))}
    </div>
  );
}
