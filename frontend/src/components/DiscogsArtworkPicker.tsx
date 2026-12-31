import { ZoomIn } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";

// Allow time for the server's 15-second Discogs deadline, but also bound a stalled connection.
const PHOTO_REQUEST_TIMEOUT_MS = 20_000;

interface DiscogsArtworkPickerProps {
  releaseId: number;
  disabled: boolean;
  onSelect: (url: string) => void;
  onZoom?: (url: string, label: string) => void;
  selected?: string | null;
  browseLabel?: string;
  defaultOpen?: boolean;
}

export function DiscogsArtworkPicker({
  releaseId,
  disabled,
  onSelect,
  onZoom,
  selected,
  browseLabel = "Browse this pressing's Discogs photos",
  defaultOpen = false,
}: DiscogsArtworkPickerProps) {
  const [gallery, setGallery] = useState<{
    releaseId: number;
    photos: Awaited<ReturnType<typeof api.getReleaseImages>>;
  }>();
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(defaultOpen);
  const photos = gallery?.releaseId === releaseId ? gallery.photos : undefined;
  const loading = open && !photos;

  useEffect(() => {
    if (!loading) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      controller.abort();
      setError("Loading Discogs photos timed out.");
      setOpen(false);
    }, PHOTO_REQUEST_TIMEOUT_MS);
    api
      .getReleaseImages(releaseId, controller.signal)
      .then((photos) => {
        if (!controller.signal.aborted) setGallery({ releaseId, photos });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load Discogs photos");
        setOpen(false);
      });
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loading, releaseId]);

  return (
    <div className="space-y-2">
      {loading && <span role="status" className="mr-3 text-xs text-muted">Loading photos...</span>}
      <button
        type="button"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          setError(null);
          setOpen(!open);
        }}
        className="text-xs text-accent underline underline-offset-4 transition hover:text-ink disabled:opacity-50"
      >
        {loading ? "Cancel" : open ? "Hide Discogs photos" : error ? "Retry loading photos" : browseLabel}
      </button>
      {error && <p role="alert" className="text-xs text-loss">{error}</p>}
      {open && photos && (
        photos.length === 0 ? (
          <p className="text-xs text-muted">No photos available for this pressing.</p>
        ) : (
          <div
            data-testid="discogs-artwork-scroll"
            className="max-h-72 overflow-y-auto overscroll-contain p-1"
          >
            <div
              data-testid="discogs-artwork-grid"
              className="grid grid-cols-3 gap-2 sm:grid-cols-4"
            >
              {photos.map(({ url, thumbnail }, index) => {
                const label = `Discogs photo ${index + 1}`;
                return (
                  <div key={url} className="relative">
                    <button
                      type="button"
                      disabled={disabled}
                      aria-pressed={selected === url}
                      onClick={() => onSelect(url)}
                      className="block w-full overflow-hidden rounded-[2px] border border-ink/[0.14] bg-canvas-deep p-0 transition hover:border-accent/55 aria-pressed:ring-2 aria-pressed:ring-accent"
                    >
                      <span className="relative block aspect-square w-full">
                        <img
                          className="absolute inset-0 h-full w-full object-contain"
                          src={thumbnail}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          alt={label}
                        />
                      </span>
                    </button>
                    {onZoom && (
                      <button
                        type="button"
                        aria-label={`Zoom ${label}`}
                        aria-haspopup="dialog"
                        onClick={() => onZoom(url, label)}
                        className="absolute bottom-1 right-1 cursor-zoom-in rounded-full border border-ink/20 bg-canvas-deep p-2 text-ink hover:text-accent"
                      >
                        <ZoomIn size={14} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )
      )}
    </div>
  );
}
