import { ArrowDownWideNarrow, ArrowUpNarrowWide } from "lucide-react";
import { isAlphabetical, type ShelfSort } from "../lib/shelfSort";

interface Props<K extends string> extends ShelfSort<K> {
  label?: string;
  storageKey: string;
  fields: Record<K, string>;
  onChange: (sort: ShelfSort<K>) => void;
}

export function ShelfSortControls<K extends string>({
  label = "Sort by",
  storageKey,
  fields,
  sortBy,
  sortDir,
  onChange,
}: Props<K>) {
  const change = (next: ShelfSort<K>) => {
    onChange(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Sorting still works for this visit when storage is disabled.
    }
  };
  const asc = sortDir === "asc";
  const direction = isAlphabetical(sortBy)
    ? asc ? "A–Z" : "Z–A"
    : sortBy === "count"
      ? asc ? "Fewest first" : "Most first"
      : asc ? "Ascending" : "Descending";
  const DirectionIcon = asc ? ArrowUpNarrowWide : ArrowDownWideNarrow;
  return (
    <div className="order-last flex w-full min-w-0 items-center gap-1.5 font-mono text-[10px] text-muted sm:order-none sm:w-auto">
      <label className="flex min-w-0 flex-auto items-center gap-2 whitespace-nowrap uppercase tracking-wider">
        <span className="max-[360px]:sr-only">{label}</span>
        <select
          className="h-7 min-w-0 flex-auto rounded-[2px] border border-ink/[0.13] bg-transparent px-1.5 text-xs text-ink hover:border-accent/50"
          aria-label={label}
          value={sortBy}
          onChange={(event) => {
            const field = event.target.value as K;
            change({ sortBy: field, sortDir: isAlphabetical(field) ? "asc" : "desc" });
          }}
        >
          {(Object.keys(fields) as K[]).map((key) => (
            <option key={key} value={key}>{fields[key]}</option>
          ))}
        </select>
      </label>
      <button
        type="button"
        aria-label={`${label} ${fields[sortBy]}: ${direction}. Switch to ${asc ? "descending" : "ascending"}`}
        title={`Sort ${asc ? "descending" : "ascending"}`}
        onClick={() => change({ sortBy, sortDir: asc ? "desc" : "asc" })}
        className="inline-flex h-7 items-center whitespace-nowrap rounded-[2px] border border-ink/[0.13] px-2 text-ink hover:border-accent/50 hover:text-accent"
      >
        {isAlphabetical(sortBy) || sortBy === "count" ? direction : (
          <DirectionIcon className="h-3.5 w-3.5" />
        )}
      </button>
    </div>
  );
}
