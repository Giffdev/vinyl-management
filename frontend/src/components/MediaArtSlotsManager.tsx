import { Check, ChevronDown, ChevronUp, Loader2, RefreshCw, Sparkles, ZoomIn } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import type { MediaArtSlotInfo, MediaArtSlotsResponse } from "../types";
import { ArtworkZoom } from "./ArtworkZoom";
import { DiscogsArtworkPicker } from "./DiscogsArtworkPicker";
import { MediaArtCircleCropModal } from "./MediaArtCircleCropModal";

interface MediaArtSlotsManagerProps {
  releaseId: number;
  refreshKey: string;
  llmConfigured?: boolean;
  aiModel?: string | null;
  embedded?: boolean;
  onUpdated: (res: MediaArtSlotsResponse) => void;
  onToast?: (msg: string) => void;
  onError?: (msg: string | null) => void;
}

function ArtworkTile({
  slot, action, selected, disabled, candidate = false, onClick, onZoom,
}: {
  slot: MediaArtSlotInfo;
  action: string;
  selected: boolean;
  disabled: boolean;
  candidate?: boolean;
  onClick: () => void;
  onZoom: (url: string, label: string) => void;
}) {
  const label = candidate ? `Option: ${slot.label}` : slot.label;
  return (
    <div className="relative min-w-0" data-testid={candidate ? undefined : `media-art-slot-${slot.slot}`}>
      <button
        type="button"
        aria-label={action}
        aria-pressed={selected}
        disabled={disabled}
        onClick={onClick}
        className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-[2px] border border-ink/15 bg-canvas-deep px-1 py-3 text-ink transition hover:border-accent/70 focus-visible:outline-accent aria-pressed:border-accent aria-pressed:bg-accent/10"
      >
        <span className={`block overflow-hidden border border-ink/20 ${
          slot.category === "shells"
            ? "h-11 w-[70px] rounded-[2px]"
            : candidate ? "h-20 w-20 rounded-full sm:h-24 sm:w-24" : "h-16 w-16 rounded-full"
        }`}>
          {slot.url ? (
            <img src={slot.url} alt={label} className="h-full w-full object-cover" draggable={false} />
          ) : (
            <span className="flex h-full items-center justify-center text-xs text-muted">Empty</span>
          )}
        </span>
        <span className="font-mono text-[10px] uppercase tracking-wide">
          {candidate && !slot.unused && !selected ? "On " : ""}{slot.label}
        </span>
        {!candidate && (
          <span className="text-xs text-accent">{selected ? "Choosing image" : "Choose image"}</span>
        )}
        {candidate && selected && (
          <span className="inline-flex items-center gap-1 text-xs text-accent"><Check size={13} /> Current</span>
        )}
      </button>
      {slot.url && (
        <button
          type="button"
          aria-label={`Zoom ${label}`}
          aria-haspopup="dialog"
          onClick={() => slot.url && onZoom(slot.url, slot.label)}
          className="absolute right-1 top-1 cursor-zoom-in rounded-full border border-ink/20 bg-canvas-deep p-2 text-ink hover:border-accent hover:text-accent"
        >
          <ZoomIn aria-hidden="true" size={14} />
        </button>
      )}
    </div>
  );
}

export function MediaArtSlotsManager(props: MediaArtSlotsManagerProps) {
  return <ArtworkSlots key={props.releaseId} {...props} />;
}

function ArtworkSlots({
  releaseId,
  refreshKey,
  llmConfigured = false,
  aiModel = null,
  embedded = false,
  onUpdated,
  onToast,
  onError,
}: MediaArtSlotsManagerProps) {
  const [data, setData] = useState<MediaArtSlotsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rescanning, setRescanning] = useState(false);
  const [autoCropping, setAutoCropping] = useState(false);
  const [target, setTarget] = useState<number | null>(null);
  const [preview, setPreview] = useState<{ url: string; label: string } | null>(null);
  const [editingSlot, setEditingSlot] = useState<MediaArtSlotInfo | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [slotsExpanded, setSlotsExpanded] = useState(true);
  const gallery = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (target !== null) gallery.current?.scrollIntoView?.({ block: "nearest" });
  }, [target]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLocalError(null);
    api.getMediaArtSlots(releaseId)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setLocalError(err instanceof Error ? err.message : "Could not load artwork");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [releaseId, refreshKey]);

  const slots = data?.slots.filter((s) => !s.unused) ?? [];
  if (!data || !slots.length) {
    return localError ? <p role="alert" className="text-xs text-loss">{localError}</p> : null;
  }
  const selected = slots.find((s) => s.slot === target);
  const options = new Map<string, MediaArtSlotInfo>();
  for (const slot of data.slots) {
    if (slot.category !== selected?.category || !slot.filename || !slot.url) continue;
    if (slot === selected || !options.has(slot.filename)) options.set(slot.filename, slot);
  }
  const choices = [...options.values()].sort((a, b) => Number(!!b.unused) - Number(!!a.unused));
  const busy = loading || saving || rescanning || autoCropping;
  const zoom = (url: string, label: string) => setPreview({ url, label });

  const assign = async (image: string | null) => {
    if (busy || !selected) return;
    setSaving(true);
    setLocalError(null);
    onError?.(null);
    try {
      const res = await api.assignMediaArtSlot(releaseId, {
        category: selected.category, slot: selected.slot, image,
      });
      setData(res);
      onUpdated(res);
      onToast?.(`${image ? "Updated" : "Cleared"} ${selected.label}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to update side artwork";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleAutoCropAll = async () => {
    if (busy) return;
    setAutoCropping(true);
    setLocalError(null);
    onError?.(null);
    try {
      const res = await api.aiAutofitAllMediaArt(
        releaseId,
        aiModel ? { model: aiModel } : {},
      );
      setData(res);
      onUpdated(res);
      if (res.recalibrated === 0 && res.skipped === 0) {
        onToast?.("No label photos to auto-crop");
      } else if (res.skipped > 0) {
        onToast?.(
          `AI auto-cropped ${res.recalibrated} ${res.recalibrated === 1 ? "side" : "sides"} (${res.skipped} skipped)`,
        );
      } else {
        onToast?.(
          `AI auto-cropped ${res.recalibrated} ${res.recalibrated === 1 ? "side" : "sides"} (${res.model_short_label})`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "AI Auto-Crop failed";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setAutoCropping(false);
    }
  };

  const handleRescan = async () => {
    if (busy) return;
    setRescanning(true);
    setLocalError(null);
    onError?.(null);
    try {
      const res = await api.rescanMediaArt(releaseId);
      setData(res);
      onUpdated(res);
      const count = res.slots.filter((s) => !s.unused && s.url).length;
      onToast?.(`CV re-detect found ${count} ${count === 1 ? "side" : "sides"}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "CV re-detect failed";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setRescanning(false);
    }
  };

  const slotsHeading = slots.every((s) => s.category === "shells")
    ? "Shell Artwork Slots"
    : slots.every((s) => s.category === "discs" && !s.label.startsWith("LP "))
      ? "Disc Artwork Slots"
      : "Side Artwork Slots";

  const denseGrid = embedded && slots.length >= 6;
  const grid = embedded ? "grid grid-cols-2 gap-2" : "grid grid-cols-2 gap-2 sm:grid-cols-4";

  return (
    <section
      data-testid="media-art-slots-manager"
      className={embedded ? "" : "border-t border-ink/15 pt-6"}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {denseGrid ? (
            <button
              type="button"
              data-testid="media-art-slots-collapse-toggle"
              aria-expanded={slotsExpanded}
              onClick={() => setSlotsExpanded((v) => !v)}
              className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--detail-accent)] transition hover:text-ink"
            >
              <span>{slotsHeading}</span>
              <span className="rounded-[2px] border border-ink/20 bg-canvas-deep px-1.5 py-px text-[9px] text-accent tabular-nums">
                {slots.length}
              </span>
              {slotsExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          ) : (
            <h2 className="font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--detail-accent)]">
              {slotsHeading}
            </h2>
          )}
          {data.manual && (
            <span
              data-testid="media-art-manual-badge"
              className="rounded-[2px] border border-accent/60 bg-canvas-deep px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.06em] text-accent"
            >
              Manually tuned
            </span>
          )}
          {data.media_art_hidden && (
            <span className="rounded-[2px] bg-canvas-deep px-1.5 py-0.5 font-mono text-[9.5px] text-muted">
              Hidden on stage
            </span>
          )}
        </div>
        {!embedded && (
          <div className="flex flex-wrap items-center gap-2">
            {llmConfigured && (
              <button
                type="button"
                data-testid="media-art-autofit-all"
                disabled={busy}
                onClick={() => void handleAutoCropAll()}
                className="inline-flex items-center gap-1.5 rounded-[2px] border border-accent/55 px-2.5 py-1 text-xs text-accent disabled:opacity-45"
              >
                {autoCropping ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles size={12} />}
                {autoCropping ? "Auto-Cropping…" : "AI Auto-Crop All"}
              </button>
            )}
            <button
              type="button"
              data-testid="media-art-rescan-cv"
              disabled={busy}
              onClick={() => void handleRescan()}
              className="inline-flex items-center gap-1.5 rounded-[2px] border border-ink/20 px-2.5 py-1 text-xs text-ink disabled:opacity-45"
            >
              <RefreshCw className={`h-3 w-3 ${rescanning ? "animate-spin" : ""}`} />
              {rescanning ? "Re-detecting…" : "Re-detect (CV)"}
            </button>
          </div>
        )}
      </div>

      {(!denseGrid || slotsExpanded) && (
        <>
          <div className={`${grid} ${denseGrid ? "max-h-80 overflow-y-auto" : ""}`}>
            {slots.map((slot) => (
              <ArtworkTile
                key={slot.slot}
                slot={slot}
                action={`Choose image for ${slot.label}`}
                selected={selected === slot}
                disabled={busy}
                onClick={() => {
                  setLocalError(null);
                  setTarget(selected === slot ? null : slot.slot);
                }}
                onZoom={zoom}
              />
            ))}
          </div>
          {selected && (
            <div ref={gallery} role="group" aria-label={`Images for ${selected.label}`}
              className="mt-3 space-y-3 border-l-2 border-accent bg-surface p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-ink">{selected.label}</h3>
                <button type="button" disabled={busy} onClick={() => setTarget(null)}
                  className="text-xs text-accent hover:underline">Done</button>
              </div>
              <p className="text-xs text-muted" role="status">
                {saving ? "Saving artwork..." : "Choose an image to save it here. Other sides stay the same."}
              </p>
              {choices.length > 0 && (
                <div className={`${grid} max-h-80 overflow-y-auto overscroll-contain`}>
                  {choices.map((option) => (
                    <ArtworkTile
                      key={option.filename}
                      slot={option}
                      action={`Use ${option.label} for ${selected.label}`}
                      selected={option.filename === selected.filename}
                      disabled={busy || option.filename === selected.filename}
                      candidate
                      onClick={() => option.filename && void assign(option.filename)}
                      onZoom={zoom}
                    />
                  ))}
                </div>
              )}
              <DiscogsArtworkPicker
                releaseId={releaseId}
                disabled={busy}
                selected={selected.source_url}
                defaultOpen={choices.length === 0}
                onSelect={(url) => void assign(url)}
                onZoom={zoom}
              />
              <div className="flex flex-wrap gap-4 border-t border-ink/15 pt-2 text-xs">
                {selected.category !== "shells" && (
                  <button type="button" aria-label={`Adjust circle for ${selected.label}`}
                    className="text-muted hover:text-ink" disabled={busy}
                    onClick={() => setEditingSlot(selected)}>Adjust crop</button>
                )}
                {selected.url && (
                  <button type="button" aria-label={`Clear ${selected.label}`} disabled={busy}
                    className="text-muted hover:text-loss" onClick={() => void assign(null)}>Clear image</button>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {localError && <p role="alert" className="mt-2.5 text-xs text-loss">{localError}</p>}
      {preview && (
        <ArtworkZoom title={preview.label} label={slotsHeading} src={preview.url} onClose={() => setPreview(null)} />
      )}
      {editingSlot && (
        <MediaArtCircleCropModal
          releaseId={releaseId}
          slot={editingSlot}
          llmConfigured={llmConfigured}
          aiModel={aiModel}
          onClose={() => setEditingSlot(null)}
          onApplied={(res) => {
            setData(res);
            onUpdated(res);
            onToast?.(`Updated crop for ${editingSlot.label}`);
          }}
        />
      )}
    </section>
  );
}
