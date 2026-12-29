import { useMemo, useState } from "react";
import {
  dnaMediaScopes,
  filterByMediaScope,
  isNonVinylRelease,
  mediaUnitCounts,
  resolveDnaMediaScope,
  VINYL_MEDIUM,
} from "../lib/media";
import { computeMediaBreakdown, computePressingBreakdown } from "../lib/pressingBreakdown";
import type { ShowcaseRelease } from "../showcaseTypes";
import type { CoverPaletteMap } from "../types";
import { ColorSpectrumLab } from "./ColorSpectrumLab";
import { PhysicsPressingCrate } from "./PhysicsPressingCrate";
import {
  DnaMediaFilter,
  MediaBreakdownSection,
  PressingBreakdownSection,
} from "./PressingBreakdownSection";
import { ShelfFactsStrip } from "./ShelfFactsStrip";

export interface ShowcaseDnaViewProps {
  items: ShowcaseRelease[];
  totalRecords: number;
  overlayOpen: boolean;
  onOpenRelease: (el: HTMLElement | null, releaseId: number) => void;
  formatCoverSrc?: (url: string | null) => string | null;
}

export function ShowcaseDnaView({
  items,
  totalRecords,
  overlayOpen,
  onOpenRelease,
  formatCoverSrc,
}: ShowcaseDnaViewProps) {
  const scopes = useMemo(() => dnaMediaScopes(items), [items]);
  const [chosenScope, setChosenScope] = useState<string | null>(null);
  const scope = resolveDnaMediaScope(scopes, chosenScope);
  const isVinylScope = scope === VINYL_MEDIUM.type;
  const dnaItems = useMemo(() => filterByMediaScope(items, scope), [items, scope]);
  const crateItems = useMemo(
    () => dnaItems.filter((item) => !isNonVinylRelease(item.formats)),
    [dnaItems],
  );
  const scopeRecords = Math.max(0, totalRecords - (items.length - dnaItems.length));

  const palettes = useMemo<CoverPaletteMap>(() => {
    const map: CoverPaletteMap = {};
    for (const item of dnaItems) {
      if (item.cover_palette) {
        map[String(item.release_id)] = item.cover_palette;
      }
    }
    return map;
  }, [dnaItems]);

  const pressingBreakdown = useMemo(
    () => (isVinylScope ? computePressingBreakdown(dnaItems) : null),
    [isVinylScope, dnaItems],
  );
  const mediaBreakdown = useMemo(
    () => (isVinylScope ? null : computeMediaBreakdown(dnaItems)),
    [isVinylScope, dnaItems],
  );
  const pressingDiscs = pressingBreakdown?.total_discs ?? 0;
  const unitsLabel = isVinylScope
    ? `${pressingDiscs} ${pressingDiscs === 1 ? "LP" : "LPs"}`
    : mediaUnitCounts(dnaItems).join(" · ");

  return (
    <div className="space-y-6 sm:space-y-8 [&>.border-b+section]:border-t-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-[rgba(242,236,225,0.12)] pb-3">
        <div className="min-w-0">
          <h1 className="font-serif text-[22px] font-medium leading-tight text-[#f2ece1] sm:text-[26px]">
            Collector DNA
          </h1>
          <p className="mt-0.5 font-mono text-[10.5px] text-[#a39686]">
            Chromatic sleeve spectrum, interactive wax crate &amp; pressing finish profile
          </p>
        </div>
        <span className="shrink-0 font-mono text-[10.5px] tracking-[0.05em] text-[#a39686] tabular-nums">
          {scopeRecords} {scopeRecords === 1 ? "Record" : "Records"} · {unitsLabel}
        </span>
      </div>

      <DnaMediaFilter scopes={scopes} value={scope} onChange={setChosenScope} />

      {dnaItems.length === 0 ? (
        <div className="py-20 text-center font-serif text-base italic text-[#a39686]">
          No releases in this archive yet.
        </div>
      ) : (
        <>
          <ColorSpectrumLab
            items={dnaItems}
            palettes={palettes}
            paletteStatus="ready"
            onOpenRelease={onOpenRelease}
            formatCoverSrc={formatCoverSrc}
          />

          {crateItems.length > 0 && (
            <>
              <PhysicsPressingCrate
                items={crateItems}
                onOpenRelease={onOpenRelease}
                paused={overlayOpen}
                formatCoverSrc={formatCoverSrc}
              />

              <ShelfFactsStrip items={crateItems} />
            </>
          )}

          {pressingBreakdown && <PressingBreakdownSection breakdown={pressingBreakdown} />}
          {mediaBreakdown && <MediaBreakdownSection breakdown={mediaBreakdown} />}
        </>
      )}
    </div>
  );
}

export default ShowcaseDnaView;
